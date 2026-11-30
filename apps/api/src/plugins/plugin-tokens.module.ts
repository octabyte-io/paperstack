import { Module } from '@nestjs/common';
import { PluginScreens } from './plugin-screens.js';
import { PluginTokens } from './plugin-tokens.js';

/**
 * Plugin tokens (ADR 0072), for the signed-in guard that takes them and the worker that makes
 * them, and the plugins requests from plugin screens come through (ADR 0091), for the guard. Needs
 * the plugin catalogue (`PluginCatalogueModule`), which the app offers everywhere.
 */
@Module({ providers: [PluginTokens, PluginScreens], exports: [PluginTokens, PluginScreens] })
export class PluginTokensModule {}
