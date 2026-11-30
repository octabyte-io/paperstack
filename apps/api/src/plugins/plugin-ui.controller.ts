import { Controller, Get } from '@nestjs/common';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { Responds } from '../api-pattern/responds.js';
import { AnyRole } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { PluginUIService } from './plugin-ui.js';
import { PluginUIList } from './plugin-ui.schemas.js';

/** What plugins add to the document page (ADR 0101), for anyone signed in. */
@InternalEndpoint(
  'Plugin buttons and sections are drawn in the browser for the person looking; no token draws them.',
)
@Controller('v1/plugin-ui')
export class PluginUIController {
  constructor(private readonly pluginUI: PluginUIService) {}

  @Get()
  @Endpoint({
    id: 'listPluginUI',
    summary: 'List plugin UI',
    description:
      'Lists, by name, each plugin installed in the caller’s organization that is on and not held off (its folder, its fit or a required setting empty), official or not: its display name and version, its toolbar button, actions-menu items, fact lines, list actions and row-menu items, its section, shown natively from its UI file addresses for an official plugin, else in a sandboxed frame from its frame page address (`getPluginFramePage`), and, only for an official plugin, its tab, each in its manifest’s order and only when the caller’s role holds the action its call needs (with the call’s kind) or, for a list action, its `needs`. A client orders plugins by display name, then name, and shows an entry on a document only where the caller has View on it for a `read` call or Edit for a `change` call (for a list action, the level its `needs` implies), the document is not in the trash, and plugins can see it (`pluginsCanSee`). Never lists a plugin’s settings section, settings or scopes, or a plugin that is off or held off.',
  })
  @AnyRole()
  @Responds(PluginUIList)
  list(@SignedIn() signedIn: SignedInContext): Promise<PluginUIList> {
    return this.pluginUI.of(signedIn);
  }
}
