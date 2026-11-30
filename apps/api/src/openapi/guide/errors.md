# Errors

When a call fails, the answer has a 4xx or 5xx status and a problem-details body (`application/problem+json`, RFC 9457) such as:

```json
{
  "type": "about:blank",
  "title": "Not Found",
  "status": 404,
  "detail": "This document does not exist or you cannot see it.",
  "code": "document_not_found"
}
```

Branch on `code`, never on `title` or `detail`: those are for people, and their wording may change in any release. Some codes carry more fields, named in the table below, such as `errors` with `validation_failed`, listing every bad input field.

Expect codes, fields and enum values your script doesn't know yet: new ones may appear in any release. Handle an unknown code by its HTTP status, and ignore fields you don't use.

Every code the API sends:

<!-- error-codes -->
