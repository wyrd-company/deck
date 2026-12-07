---
deck: patch
---

Update Deck's YAML parser to v4, which tightens YAML syntax checks. Add a space before an inline comment that immediately follows a quoted configuration value. Double-quoted strings now accept escaped slashes (`\/`). Remove the backslash before an apostrophe (`\'`) inside a double-quoted value.
