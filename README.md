# KPK permissions tools

GitHub Pages: https://jktranslator.github.io/kpk-permissions/

- `index.html`: the hub, one button per tool.
- `review/`: the transaction review and permission builder app. It calls KPK's review server; every call needs the
  review token, pasted once in your own browser. The page holds no data and no key.
- `ens/`, `nexus/`: each client's Zodiac Roles permissions, read from chain and refreshed daily, with an Ask box.
  CoW DAO's page is https://jktranslator.github.io/cow-permissions/.

Written by the review server (roles-tx-review, `review/pages.py` and `review/publicpage.py`); do not edit by hand.
