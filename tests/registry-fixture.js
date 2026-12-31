/** registry v2 fixture builders for tests: project with one
 * component (named after the project) unless overridden. */
export const env = (host, extra = {}) => ({
  host, tenancy: "resident",
  placement: { pool: "shared-services", host: "ec2" }, ...extra });
export const comp = (name, environments, extra = {}) =>
  ({ name, kind: "service", ...extra, environments });
export const proj = (name, environments, extra = {}, compExtra = {}) =>
  ({ ...extra, components: [comp(name, environments, compExtra)] });
export const registryOf = (projects) =>
  ({ _meta: { schema: "casu.registry", version: 2 }, projects });
