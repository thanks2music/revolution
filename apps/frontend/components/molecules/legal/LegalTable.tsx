import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';

/**
 * 規約の表を、行ごとのカードにする (Figma v5 A-1 の「委託先」「外部送信」)。
 *
 * 文面の正本 (MDX) は Markdown の表のまま書き、見た目だけをカードにする (文面を読む人と弁護士が、
 * 表として読めるように)。1 列目をカードの見出しにし、2 列目からは「見出し: 値」の行にする。
 */

type Props = { children?: ReactNode };

function childrenOf(node: ReactNode): ReactNode[] {
  if (!isValidElement(node)) return [];
  return Children.toArray((node as ReactElement<Props>).props.children);
}

/** 要素の中の文字だけを取り出す (見出しのセルは文字だけのはず) */
function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement(node)) return textOf((node as ReactElement<Props>).props.children);
  return '';
}

/** `<table>` の children (thead・tbody の要素) から、見出しと行を取り出す (Layer 1、純粋関数) */
export function tableToRecords(children: ReactNode): { headers: string[]; rows: ReactNode[][] } {
  const parts = Children.toArray(children).filter(isValidElement);
  const rowsOf = (part: ReactNode) => childrenOf(part).filter(isValidElement);
  const cellsOf = (row: ReactNode) => childrenOf(row).filter(isValidElement);

  const head = parts.find((p) => p.type === 'thead');
  const body = parts.find((p) => p.type === 'tbody');
  const headerRow = head ? rowsOf(head)[0] : undefined;
  const headers = headerRow ? cellsOf(headerRow).map(textOf) : [];
  const rows = body ? rowsOf(body).map((row) => cellsOf(row).map((cell) => childrenOf(cell))) : [];
  return { headers, rows };
}

export function LegalTable({ children }: Props) {
  const { headers, rows } = tableToRecords(children);
  return (
    <ul className="space-y-2">
      {rows.map((cells, i) => (
        <li key={i} className="rounded-xl bg-bg-primary px-3 py-2.5">
          <p className="text-[0.8125rem] font-bold leading-[1.6] text-ink-strong">{cells[0]}</p>
          <dl className="mt-0.5 text-xs leading-[1.65] text-ink-body">
            {cells.slice(1).map((cell, j) => (
              <div key={j} className="flex gap-1">
                <dt className="shrink-0">{headers[j + 1]}:</dt>
                <dd>{cell}</dd>
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ul>
  );
}
