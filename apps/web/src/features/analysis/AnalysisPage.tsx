import { Stack, Table, Title } from "@mantine/core";
import { NotImplementedNotice } from "../../components/NotImplementedNotice";

// 画面の見た目を確認するための例です。API からは取得していません。
const exampleRows = [
  { label: "お題", value: "無人島に一つだけ持っていくなら、何を選びますか？" },
  { label: "あなたの回答（例）", value: "ナイフ。食べ物を手に入れたり道具を作ったりできるから。" },
  { label: "AI の意見（例）", value: "浄水器。きれいな水がないと数日も過ごせないから。" },
  {
    label: "違い（例）",
    value: "あなたは「道具を作る力」、AI は「生きるための水」を重視しています。",
  },
];

/** 自分の回答と AI の独立した意見を比べる画面です（今は例だけ）。 */
export function AnalysisPage() {
  return (
    <Stack>
      <Title order={2}>AI との比較</Title>
      <NotImplementedNotice>
        下の表は画面の見た目を確認するための例です。AI
        の意見の取得と差分の分析はまだ実装していません。AI
        の意見は、利用者が回答した後にだけ表示する予定です。
      </NotImplementedNotice>
      <Table withTableBorder>
        <Table.Tbody>
          {exampleRows.map((row) => (
            <Table.Tr key={row.label}>
              <Table.Th w={180}>{row.label}</Table.Th>
              <Table.Td>{row.value}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Stack>
  );
}
