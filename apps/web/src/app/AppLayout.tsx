import { AppShell, Button, Container, Group, Title } from "@mantine/core";
import { NavLink, Outlet } from "react-router";

const links = [
  { to: "/", label: "今日のお題" },
  { to: "/analysis", label: "AI との比較" },
  { to: "/diary", label: "日記" },
];

/** すべての画面に共通するヘッダーとナビゲーションです。 */
export function AppLayout() {
  return (
    <AppShell header={{ height: 64 }} padding="md">
      <AppShell.Header>
        <Container size="md" h="100%">
          <Group h="100%" justify="space-between">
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
          </Group>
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
