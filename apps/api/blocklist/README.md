# Common passwords blocklist

`common-passwords.txt` is the password rulebook's offline blocklist (`src/passwords/password-rules.ts`): a
password a user chooses is refused if, NFKC-normalized and lowercased, it is one of these lines. It ships
with the api and is read from disk, so the check works on an air-gapped install.

- **Source:** [SecLists](https://github.com/danielmiessler/SecLists),
  `Passwords/Common-Credentials/xato-net-10-million-passwords-1000000.txt` (the top million of Mark Burnett's
  10 million password dump, most common first), downloaded October 2026.
- **How it was made:** the first 10,000 distinct entries, lowercased, that are 12 to 128 characters long
  (shorter ones are already refused by the length rule):
  `awk 'length>=12 && length<=128 {l=tolower($0); if(!(l in s)){s[l]=1; print l}}' xato-net-10-million-passwords-1000000.txt | head -10000`
- **Licence:** SecLists is MIT-licensed, Copyright (c) 2018 Daniel Miessler.

The list holds real leaked passwords, some of them rude; it is data, not something to read.
