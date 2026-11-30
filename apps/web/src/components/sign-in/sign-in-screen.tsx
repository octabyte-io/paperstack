import { BrandCard } from '@paperstack/ui/components/brand-card';
import type { ComponentProps } from 'react';
import { SignInForm } from '@/components/sign-in/sign-in-form';

/** The logo above one centred solid card holding the sign-in form; full width on phones. */
export function SignInScreen(props: ComponentProps<typeof SignInForm>) {
  return (
    <BrandCard>
      <SignInForm {...props} />
    </BrandCard>
  );
}
