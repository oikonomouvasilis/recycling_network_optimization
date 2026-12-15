import { HelpTitle, type HelpText } from "./Help";
import { Badge, Card, Group, Stack, Text } from "@mantine/core";
import { useCase } from "../state";

/** Checks of the saved case whose id starts with one of `prefixes` (problems first). */
export function ChecksBox({ prefixes, title = "Checks (saved case)", help }: { prefixes: string[]; title?: string; help?: HelpText }) {
  const { validation, dirty } = useCase();
  const list = (validation?.checks ?? []).filter((c) => prefixes.some((p) => c.id.startsWith(p)));
  if (!list.length) return null;
  const order = (c: (typeof list)[number]) => (c.ok ? 2 : c.level === "error" ? 0 : 1);
  return (
    <Card withBorder padding="sm">
      <Group justify="space-between" mb={4}>
        {help ? <HelpTitle title={title} help={help} /> : <Text size="sm" fw={500}>{title}</Text>}
        {dirty.size > 0 && <Text size="xs" c="orange">unsaved changes: save to check them</Text>}
      </Group>
      <Stack gap={2}>
        {[...list].sort((a, b) => order(a) - order(b)).map((c) => (
          <Group key={c.id} gap="xs" wrap="nowrap" align="flex-start">
            <Badge size="xs" w={60} color={c.ok ? "green" : c.level === "error" ? "red" : c.level === "warning" ? "yellow" : "gray"}>
              {c.ok ? (c.level === "info" ? "info" : "pass") : c.level}
            </Badge>
            <Text size="xs">{c.name}<Text span size="xs" c="dimmed"> — {c.detail}</Text></Text>
          </Group>
        ))}
      </Stack>
    </Card>
  );
}
