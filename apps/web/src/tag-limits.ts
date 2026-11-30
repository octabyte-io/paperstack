// The api's limits on tags (and on a filter's tags and field conditions together), as the web shows
// and keeps to them.

/** The most tags the documents list can be filtered by. */
export const filterTagsMax = 10;

/** The most tags one document can have. */
export const documentTagsMax = 50;

/** The longest a tag name can be, in characters. */
export const tagNameMaxLength = 50;

/** The note when a filter already has the most tags it can. */
export const filterFullNote = `A filter can have at most ${String(filterTagsMax)} tags`;

/** The most tags and field conditions a filter can have together. */
export const filterPartsMax = 10;

/** The note when a filter already has the most tags and field conditions it can together. */
export const filterPartsFullNote = `A filter can have at most ${String(filterPartsMax)} tags and field conditions together`;

/** The most field conditions a filter can have. */
export const filterConditionsMax = 5;

/** The note when a filter already has the most field conditions it can. */
export const filterConditionsFullNote = `A filter can have at most ${String(filterConditionsMax)} field conditions`;
