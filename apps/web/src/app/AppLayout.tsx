import { AppShell, Button, Container, Flex, Group, Title } from "@mantine/core";
import { NavLink, Outlet } from "react-router";

const links = [
  { to: "/", label: "今日のお題" },
  { to: "/analysis", label: "AI との比較" },
  { to: "/diary", label: "日記" },
];

/** すべての画面に共通するヘッダーとナビゲーションです。 */
export function AppLayout() {
  // スマホ幅（sm 未満）ではタイトルとナビを 2 段に分け、ヘッダーを高くします。
  return (
    <AppShell header={{ height: { base: 100, sm: 64 } }} padding="md">
      <AppShell.Header>
        <Container size="md" h="100%">
          <Flex
            h="100%"
            direction={{ base: "column", sm: "row" }}
            justify={{ base: "center", sm: "space-between" }}
            align={{ base: "flex-start", sm: "center" }}
            gap={4}
          >
            <Title order={1} size="h3">
              差分ニキ
            </Title>
            <Group gap="xs">
              {links.map((link) => (
                <NavLink key={link.to} to={link.to} end>
                  {({ isActive }) => (
                    <Button component="span" variant={isActive ? "filled" : "subtle"} size="sm">
                      {link.label}
                    </Button>
                  )}
                </NavLink>
              ))}
            </Group>
          </Flex>
        </Container>
      </AppShell.Header>

      <AppShell.Main>
        <Container size="md">
          <Outlet />
        </Container>
      </AppShell.Main>
    </AppShell>
  );
}
