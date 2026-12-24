import type { Metadata } from 'next';
import { Board } from '@/components/Board';

export const metadata: Metadata = {
  title: 'Departure board · Bealach',
  description: 'A full-screen live departure board for one Irish station, bus stop or Luas stop.',
};

export default function BoardPage() {
  return <Board />;
}
