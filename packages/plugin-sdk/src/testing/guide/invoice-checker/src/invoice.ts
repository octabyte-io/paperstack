// The Invoice checker's one rule, shared by its event handler and its call.

/** Whether a document's title says it is an invoice, such as "Invoice March" or "ACME invoice 42". */
export const isInvoice = (title: string) => /\binvoice\b/iu.test(title);
