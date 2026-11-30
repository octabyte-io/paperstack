import { CircleAlert, Mail, MailCheck, type LucideIcon } from 'lucide-react';
import type { NoticeTone } from '@/verify-notice';

/** The verify notice's icon for each tone it uses. */
export const noticeIcon: Record<NoticeTone, LucideIcon> = {
  warning: Mail,
  info: MailCheck,
  danger: CircleAlert,
};
