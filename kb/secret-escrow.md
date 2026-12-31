# secret-escrow

provenance twin: kb/provenance/secret-escrow.md.

usb secret escrow: disaster recovery first, general secret
store second. the primary job is getting secrets back after
a disaster; storing api keys and similar blob values for
manual pull-and-place is the secondary use, and design
choices resolve in favor of recovery.

entries are provider/name with note/status metadata, so
multiple secrets per provider stay differentiated. push
appends a new version and never overwrites. there is no
delete in the interface. pull gets the latest version or a
specific one; rollback promotes an old version as the new
latest, so a mistaken entry can be rolled back to a working
unrotated one. version history is the safety mechanism, not
an audit extra.

enrollment is oz's own step, never tacitus's: the
passphrase, recovery phrase, and totp secret never enter
tacitus's context. staging material and enrollment output
are deleted only after oz confirms the recovery phrase and
totp secret are stored in their own places. related:
kb/vault.md (scoped secret drop for secrets tacitus needs
to use), kb/secrets.md.
