const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether an id from an address has the shape of the api's ids (a uuid, as documents, folders,
 * users and audit entries have), and so is worth asking the api about. Anything else can't be one,
 * and must never reach the api's path.
 */
export function isUuid(text: string): boolean {
  return uuid.test(text);
}
