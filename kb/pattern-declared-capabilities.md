# pattern: declared capabilities

provenance twin: kb/provenance/pattern-declared-capabilities.md.
design patterns namespace, casu side: when it applies.
rationale: wiki:pattern/declared-capabilities.
decisions: convention:capability-behind-adapters,
convention:capability-negotiation-versioned-floors,
convention:module-owns-domain-broker-matches-capability.

apply when a component boundary exists: cores/plugins,
modules, providers, adapters, anything another component
depends on or swaps. declare provides/requires; name the
strict mandatory subset (bare minimum to function as
intended) separately from optional capabilities, which are
declared when present and whose absence degrades an
enhancement, never breaks the contract.

providers may be bolt-on shims or overlays. first-party
implementations go through the same declaration — no
privileged path; if the house implementation needs an
undeclared door, fix the declaration. platform-promise
exceptions are allowed only when named as exceptions in
the declaration itself.

check at review: is the mandatory subset actually minimal?
does any consumer assume an undeclared capability? does
any provider get reached around the declaration?
