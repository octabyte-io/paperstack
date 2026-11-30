import { errorText } from '../logging/logged-error.js';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { and, inArray, isNull } from 'drizzle-orm';
import { Clock } from '../clock/clock.js';
import { repeat } from '../clock/repeat.js';
import { Database } from '../database/database.js';
import { KeptListen } from '../database/kept-listen.js';
import { documentExports, type ExportState } from '../database/schema/index.js';
import { emailLayout, utcDateTime } from '../mail/email-layout.js';
import { emailIsSetUp, MAIL_SETTINGS, MailSender, type MailSettings } from '../mail/mail-sender.js';
import { membershipRecipients } from '../mail/membership-recipients.js';
import { namedInLog, type Recipient } from '../mail/recipient.js';
import { exportsOverChannel } from './export-jobs.js';

/** How often the api looks anyway, for an export whose wake-up it missed (say, while it was down). */
const backstopEveryMs = 60_000;

/** Exports told in one go. */
const batchSize = 100;

/** An export now ready or failed, with who to tell. */
interface OverExport extends Recipient {
  id: string;
  scopeName: string;
  state: ExportState;
  keepUntil: Date | null;
  problem: string | null;
}

/**
 * The email to the person who started an export once it is ready (with its keep-until date) or
 * failed (with its short problem), linking to their Exports page and never to the file (ADR 0142).
 * The worker wakes it each time an export is over; it also looks when the api starts and every
 * minute. Each export is marked told before its email goes, so it is sent at most once even with
 * several api processes; a failed send is only logged. One that is over while email isn't set up,
 * or that was started on the command line, is marked told without an email, so it never gets one
 * later. No opt-out.
 */
@Injectable()
export class ExportEmails implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('Exports');
  private stopBackstop: (() => void) | undefined;
  /** The worker's wake-ups; without them, the backstop still finds every export. */
  private readonly wakeUps: KeptListen;
  private stopping = false;
  private telling: Promise<void> = Promise.resolve();
  private tellQueued = false;

  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    @Inject(MAIL_SETTINGS) private readonly settings: MailSettings,
    private readonly mail: MailSender,
  ) {
    this.wakeUps = new KeptListen(
      database,
      exportsOverChannel,
      () => void this.tell(),
      this.logger,
      {
        lost: 'Lost the connection that tells of exports over',
        failed: 'Could not listen for exports over',
      },
    );
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.wakeUps.keep();
    this.stopBackstop = repeat(() => {
      void this.wakeUps.keep();
      void this.tell();
    }, backstopEveryMs);
    await this.tell();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    this.stopBackstop?.();
    await this.wakeUps.close();
    await this.telling;
  }

  /** Tells every export over and not told yet: one run at a time, a wake-up meanwhile brings one more. */
  private tell(): Promise<void> {
    if (this.stopping || this.tellQueued) return this.telling;
    this.tellQueued = true;
    this.telling = this.telling.then(async () => {
      this.tellQueued = false;
      try {
        while ((await this.tellSome()) === batchSize);
      } catch (error) {
        this.logger.error(`Telling people their exports are over failed: ${errorText(error)}`);
      }
    });
    return this.telling;
  }

  /** Marks a batch of exports over and not told yet as told, emailing their starters; answers how many. */
  private async tellSome(): Promise<number> {
    const { db } = this.database;
    const untold = db
      .select({ id: documentExports.id })
      .from(documentExports)
      .where(
        and(inArray(documentExports.state, ['ready', 'failed']), isNull(documentExports.toldAt)),
      )
      .limit(batchSize)
      .for('update', { skipLocked: true });
    const told = await db
      .update(documentExports)
      .set({ toldAt: this.clock.now() })
      .where(and(inArray(documentExports.id, untold), isNull(documentExports.toldAt)))
      .returning({
        id: documentExports.id,
        membershipId: documentExports.membershipId,
        origin: documentExports.origin,
        scopeName: documentExports.scopeName,
        state: documentExports.state,
        keepUntil: documentExports.keepUntil,
        problem: documentExports.problem,
      });
    const setUp = emailIsSetUp(this.settings);
    const toEmail = told.filter(({ id, state, origin }) => {
      const why =
        origin === 'web'
          ? setUp
            ? undefined
            : 'email is not set up'
          : 'started on the command line';
      if (why !== undefined) this.logger.log(`Export ${id} is ${state}: no email, ${why}`);
      return why === undefined;
    });
    if (toEmail.length === 0) return told.length;
    const recipients = await membershipRecipients(
      db,
      toEmail.map((one) => one.membershipId),
    );
    for (const { membershipId, ...over } of toEmail) {
      const recipient = recipients.get(membershipId);
      if (!recipient) continue;
      await this.send({ ...over, ...recipient }).catch((error: unknown) => {
        this.logger.error(
          `Email to ${namedInLog(recipient.userId)} that export ${over.id} is ${over.state} failed: ${String(error)}`,
        );
      });
    }
    return told.length;
  }

  private async send(over: OverExport): Promise<void> {
    const publicUrl = this.settings.publicUrl ?? '';
    const { organizationName } = over;
    const what = `Your export of "${over.scopeName}"`;
    const button = { text: 'Open your exports', link: `${publicUrl}/exports` };
    const ready = over.state === 'ready';
    const content = emailLayout(
      ready
        ? {
            organizationName,
            publicUrl,
            heading: 'Your export is ready',
            paragraphs: [
              `${what} is ready to download.`,
              `It is kept until ${utcDateTime(over.keepUntil ?? this.clock.now())}, then deleted.`,
              'Only you can download it, from your Exports page.',
            ],
            button,
          }
        : {
            organizationName,
            publicUrl,
            heading: 'Your export failed',
            paragraphs: [
              `${what} failed: ${over.problem ?? 'something went wrong'}.`,
              'Start a new export to try again.',
            ],
            button,
          },
    );
    await this.mail.send({
      kind: ready ? 'export-ready' : 'export-failed',
      userId: over.userId,
      fromName: organizationName,
      to: over.email,
      subject: `${what} ${ready ? 'is ready' : 'failed'}`,
      ...content,
    });
  }
}
