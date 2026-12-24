import type { Metadata } from 'next';
import { Report } from '@/components/Report';
import { Page } from '@/components/Page';

export const metadata: Metadata = {
  title: 'Commute report · Bealach',
  description: 'How the trains and buses you’ve saved in Bealach did over the past week.',
};

export default function ReportPage() {
  return (
    <Page path="/report" title="Your commute, last 7 days" lead="How the trains and buses you’ve saved in Bealach did over the past week.">
      <Report />
    </Page>
  );
}
