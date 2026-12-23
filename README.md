# CreditLens 3.0
Independent preferred-securities research prototype by Miguel Puebla García.

## Live web deployment
Designed for free GitHub Pages in a public repository. All six web files and this README are static; no credentials, account access, order routing, paid data, or backend are required. On the repository: Settings → Pages → Deploy from a branch → main / (root) → Save. GitHub provides a URL of the form https://OWNER.github.io/creditlens/.

## Research and validation
CreditLens reads the free public Rebalancing Flow API from OFM Capital directly in the browser, checks the publication revision and every page count, normalizes exact security/ETF/date/unit observations, and generates a deterministic candidate queue. It saves the last complete valid publication in browser IndexedDB, checks for updates on opening and every 15 minutes while visible, and keeps previous data if a connection fails. A complete activity response does not imply every ETF reported on that day. No automated trade or recommendation.

The bundled initial capture contains ten actual OFM direction rows (22 December 2026; 12 of 16 funds reported on selected day). The capture is a compact transcription, not a complete raw payload. The scanner finds METAM mark/position divergence and the matched opposing USB/BAC face changes. These are research hypotheses, not execution evidence. Historical issuer evidence and conversion terms are dated and not overwritten by refresh.

The initial source and status:
- OFM Capital, Rebalancing Flow: https://rebalancingflow.ofmcapital.com/ (OFM analysis/text CC BY 4.0; ETF holdings belong to their issuers)
- https://rebalancingflow.ofmcapital.com/api/desk/activity?limit=5
- https://rebalancingflow.ofmcapital.com/api/desk/status
- https://rebalancingflow.ofmcapital.com/openapi.json
- Original SEC issuer filings and prospectus are linked in Evidence Ledger.

GitHub Pages supports static web files only. OFM explicitly documents cross-origin browser access. SEC Companyfacts is available via downloading the original JSON and analyzing the point-in-time filing directly in the browser; this version does not claim live SEC proxy access. New-issue terms are fetched on demand from OFM if the exact symbol exists in its new-issue library.

## QA and limitations
The locally bundled source-derived cases and calculations were reconciled using deterministic Python and JavaScript tests. The browser flow was exercised with genuine captured data, a synthetic pagination test fixture (not included on the site), a mocked source outage and persistent cache reload. Actual end-to-end live external refresh remains to be verified on a connected browser; the development environment could not resolve external hosts through its local Python process. No synthetic observations are shipped. No independent audit of ETF provider holdings or future returns is claimed.

All candidates require independent security terms, issuer credit, quotes, depth, borrow, fees, financing and human review before any execution decision. The project is not affiliated with or endorsed by OFM Capital.
