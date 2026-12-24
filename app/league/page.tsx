import type { Metadata } from 'next';
import { League } from '@/components/League';
import { Page } from '@/components/Page';

export const metadata: Metadata = {
  title: 'Ghost buses and late trains · Bealach',
  description: 'Which of Ireland’s buses don’t show up on live tracking, and which trains arrive late, as recorded by Bealach.',
};

export default function LeaguePage() {
  return (
    <Page path="/league" title="Ghost buses and late trains" lead="Which of Ireland’s buses don’t show up on live tracking, and which trains arrive late, as recorded by Bealach.">
      <League />
    </Page>
  );
}
