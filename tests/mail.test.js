import { test, expect } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseMime, messageFromMime, indexMessage, listMessages,
  searchMessages, createDraft, sendDraft, ingestS3,
  createMailHandler, sigv4Headers } from "../src/mail.js";

const RAW = `From: Alice <alice@example.com>
To: oz@casuconsulto.click
Subject: =?UTF-8?B?aGVsbG8gd29ybGQ=?=
Message-ID: <abc123@example.com>
Date: Thu, 31 Dec 2026 12:00:00 +0000
Content-Type: text/plain; charset=utf-8
Content-Transfer-Encoding: quoted-printable

hello=20there, this is the body.
second line.`;

test("mime parse: headers, encoded subject, qp body", () => {
  const m = messageFromMime(RAW, { s3_key: "in/abc" });
  expect(m.subject).toBe("hello world");
  expect(m.from).toContain("alice@example.com");
  expect(m.message_id).toBe("abc123@example.com");
  expect(m.body_text).toContain("hello there");
});

test("multipart: plain preferred, attachment named", () => {
  const raw = `From: a@b.c\nSubject: multi\nContent-Type: multipart/mixed; boundary="BB"\n\n--BB\nContent-Type: text/plain\n\nplain body\n--BB\nContent-Type: application/pdf; name="doc.pdf"\nContent-Disposition: attachment; filename="doc.pdf"\nContent-Transfer-Encoding: base64\n\naGVsbG8=\n--BB--\n`;
  const { body_text, attachments } = parseMime(raw);
  expect(body_text).toContain("plain body");
  expect(attachments).toEqual(["doc.pdf"]);
});

test("index dedupe + list/search", () => {
  const store = { messages: [], drafts: [], audit: [] };
  const m = messageFromMime(RAW, { s3_key: "in/abc" });
  expect(indexMessage(store, m).added).toBe(true);
  expect(indexMessage(store, m).added).toBe(false);
  expect(listMessages(store).total).toBe(1);
  expect(listMessages(store).messages[0].body_text).toBeUndefined();
  expect(searchMessages(store, "HELLO").total).toBe(1);
  expect(searchMessages(store, "nope").total).toBe(0);
});

const vars = { AWS_ACCESS_KEY_ID: "AK", AWS_SECRET_ACCESS_KEY: "SK",
  AWS_REGION: "us-east-1", SES_FROM: "auth@casuconsulto.click",
  CASU_MAIL_VERIFIED_RECIPIENTS: "oz@fbi.systems" };
const okFetch = async () => new Response(JSON.stringify({ MessageId: "ses-1" }), { status: 200 });

test("draft gate: confirm required, allowlist enforced, send indexes", async () => {
  const store = { messages: [], drafts: [], audit: [] };
  const d = createDraft(store, { to: "oz@fbi.systems", subject: "s", body: "b" });
  await expect(sendDraft(store, vars, { draft_id: d.id }, okFetch))
    .rejects.toThrow("confirm");
  const bad = createDraft(store, { to: "stranger@example.com", subject: "s", body: "b" });
  await expect(sendDraft(store, vars, { draft_id: bad.id, confirm: true }, okFetch))
    .rejects.toThrow("not verified-allowlisted");
  const out = await sendDraft(store, vars, { draft_id: d.id, confirm: true }, okFetch);
  expect(out.draft.state).toBe("sent");
  expect(store.messages[0].direction).toBe("out");
  await expect(sendDraft(store, vars, { draft_id: d.id, confirm: true }, okFetch))
    .rejects.toThrow("already sent");
});

test("send closed when allowlist empty", async () => {
  const store = { messages: [], drafts: [], audit: [] };
  const d = createDraft(store, { to: "oz@fbi.systems", subject: "s", body: "b" });
  await expect(sendDraft(store, { ...vars, CASU_MAIL_VERIFIED_RECIPIENTS: "" },
    { draft_id: d.id, confirm: true }, okFetch)).rejects.toThrow("send closed");
});

test("ingest unconfigured named; s3 fixture ingest dedupes", async () => {
  const store = { messages: [], drafts: [], audit: [] };
  await expect(ingestS3(store, vars)).rejects.toThrow("CASU_MAIL_S3_BUCKET");
  const fetchImpl = async (url) => String(url).includes("list-type")
    ? new Response("<ListBucketResult><Contents><Key>in/abc</Key></Contents></ListBucketResult>")
    : new Response(RAW);
  const v = { ...vars, CASU_MAIL_S3_BUCKET: "bkt" };
  expect((await ingestS3(store, v, fetchImpl)).added).toBe(1);
  expect((await ingestS3(store, v, fetchImpl)).skipped).toBe(1);
});

test("sigv4 shape", () => {
  const h = sigv4Headers({ method: "GET", url: "https://bkt.s3.us-east-1.amazonaws.com/?list-type=2",
    region: "us-east-1", service: "s3", accessKey: "AK", secretKey: "SK" });
  expect(h.authorization).toContain("AWS4-HMAC-SHA256 Credential=AK/");
  expect(h.authorization).toContain("/us-east-1/s3/aws4_request");
});

test("api scoped auth: 401 none, 403 wrong scope, 503 unconfigured", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mail-"));
  const v = { ...vars, CASU_MAIL_STORE: path.join(dir, "mail.json"),
    CASU_MAIL_TOKEN_READ: "r", CASU_MAIL_TOKEN_DRAFT: "d",
    CASU_MAIL_TOKEN_SEND: "s" };
  const h = createMailHandler(v, { fetchImpl: okFetch });
  const req = (route, token, method = "GET", body) => h(new Request(
    `https://x/casu${route}`, { method,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      body: body ? JSON.stringify(body) : undefined }),
    route, new URL(`https://x/casu${route}`));
  expect((await req("/mail/status")).status).toBe(401);
  expect((await req("/mail/status", "d")).status).toBe(403);
  expect((await req("/mail/status", "r")).status).toBe(200);
  expect((await req("/mail/ingest", "r", "POST", {})).status).toBe(503);
  const dr = await req("/mail/drafts", "d", "POST",
    { to: "oz@fbi.systems", subject: "hi", body: "yo" });
  expect(dr.status).toBe(201);
  const { draft } = await dr.json();
  expect((await req("/mail/send", "d", "POST",
    { draft_id: draft.id, confirm: true })).status).toBe(403);
  const sent = await req("/mail/send", "s", "POST",
    { draft_id: draft.id, confirm: true });
  expect(sent.status).toBe(200);
  const list = await (await req("/mail/messages", "r")).json();
  expect(list.total).toBe(1);
});
