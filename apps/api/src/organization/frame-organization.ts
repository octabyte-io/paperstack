import { organizations } from '../database/schema/index.js';
import { logoUrl } from './logo-url.js';

/** The organization as the app frame shows it: id, name and logo address. */
export const frameOrganization = {
  id: organizations.id,
  name: organizations.name,
  logoUrl,
};
