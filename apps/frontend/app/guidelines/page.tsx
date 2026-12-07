import type { Metadata } from 'next';

import LegalPage from '@/components/templates/LegalPage';
import { loadLegalDocument } from '@/lib/legal/document';
import { generateContentMetadata } from '@/lib/metadata';

const doc = loadLegalDocument('guidelines');

export const metadata: Metadata = generateContentMetadata({
  title: doc.title,
  description: doc.description,
  path: '/guidelines',
});

export default function Page() {
  return <LegalPage doc={doc} />;
}
