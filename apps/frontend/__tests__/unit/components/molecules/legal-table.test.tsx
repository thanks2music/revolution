import { tableToRecords } from '@/components/molecules/legal/LegalTable';

/**
 * MDX の表 (`| a | b |`) は、table の children に thead・tbody の要素として渡る。
 * MDX は要素の間に改行の文字列を挟むので、それも混ぜて渡す。
 */
describe('tableToRecords', () => {
  it('1 行目を見出しに、tbody の各行をセルの並びにする', () => {
    const children = [
      '\n',
      <thead key="h">
        <tr>
          <th>事業者</th>
          {'\n'}
          <th>用途</th>
        </tr>
      </thead>,
      '\n',
      <tbody key="b">
        <tr>
          <td>A 社</td>
          <td>
            配信 <strong>と</strong> 保存
          </td>
        </tr>
        <tr>
          <td>B 社</td>
          <td>通知</td>
        </tr>
      </tbody>,
    ];

    const { headers, rows } = tableToRecords(children);

    expect(headers).toEqual(['事業者', '用途']);
    expect(rows).toHaveLength(2);
    expect(rows[0][0]).toEqual(['A 社']);
    expect(rows[1].flat()).toEqual(['B 社', '通知']);
  });

  it('thead・tbody が無い時は空にする', () => {
    expect(tableToRecords(undefined)).toEqual({ headers: [], rows: [] });
  });
});
