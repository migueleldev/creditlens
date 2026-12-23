# CreditLens 4 — Preferred securities intelligence

Independent research prototype by Miguel Puebla García. [Open CreditLens](https://migueleldev.github.io/creditlens/).

CreditLens uses OFM Capital's public Rebalancing Flow data to detect unusual preferred and fixed-income ETF holdings changes, then displays the issuer's latest accessible financial statements for research: reported earnings, operating cash flow, actual preferred distributions where disclosed, cash and coverage. Signals are research hypotheses, not execution instructions.

## Automatic operation
- GitHub Actions checks OFM every 15 minutes (best effort, subject to runner delays), validates revision/page counts and preserves previous derived results if unavailable. Unchanged publication revisions are reused.
- The browser checks the OFM public API every 5 minutes while visible; it caches the last complete valid publication in IndexedDB. No credentials or imports.
- SEC Companyfacts is queried from the runner where accessible. On access rejection, the pipeline backs off, using issuer-published reports for configured issuers where accessible, with a six-hour refresh interval. Each report is parsed with explicit units and period checks; unavailable metrics remain missing. This is not universal issuer coverage.
- OFM public issue analytics are queried for shortlisted securities, if available.
- The schedule is not a real-time brokerage connection: holdings generally update after periodic fund disclosures; financial metrics change when reports are published. No executable bid/ask, depth or borrow prices. No order routing or predictions.
- Publication and individual report dates are disclosed. The system never treats missing dividends as zero, or cash-flow coverage as a default forecast. Bank capital and legal distribution restrictions need independent review.

## Sources
OFM Capital, Rebalancing Flow: https://rebalancingflow.ofmcapital.com/ (OFM analysis/text CC BY 4.0; ETF holdings files belong to issuers)
SEC Companyfacts: https://www.sec.gov/search-filings/edgar-application-programming-interfaces
Issuer reports: linked individually where available.

GitHub Pages is configured for the custom Actions workflow in .github/workflows/update.yml. The site includes no keys, credentials, private accounts or synthetic QA observations.
