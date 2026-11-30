import {
  File,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileType,
  type LucideIcon,
} from 'lucide-react';
import type { TypeName } from '@/document-format';

/** The icon and colour shown for each friendly type name. */
export const typeIcons: Record<TypeName, { icon: LucideIcon; color: string }> = {
  PDF: { icon: FileText, color: 'text-danger' },
  Word: { icon: FileType, color: 'text-accent' },
  Excel: { icon: FileSpreadsheet, color: 'text-success' },
  'JPG image': { icon: FileImage, color: 'text-warning' },
  'PNG image': { icon: FileImage, color: 'text-warning' },
  File: { icon: File, color: 'text-ink-3' },
};
