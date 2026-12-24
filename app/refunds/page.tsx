import type { Metadata } from 'next';
import { Refunds } from '@/components/Refunds';
import { Page } from '@/components/Page';

export const metadata: Metadata = {
  title: 'Delay refunds · Bealach',
  description: 'Find the train you took. If it arrived 60 minutes or more late, Irish Rail’s charter says you can claim part of the fare back.',
};

export default function RefundsPage() {
  return (
    <Page path="/refunds" title="Was your train an hour late?" lead="Find the train you took. If it arrived 60 minutes or more late, Irish Rail’s charter says you can claim part of the fare back.">
      <Refunds />
    </Page>
  );
}
