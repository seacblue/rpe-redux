/**
 * Visual spike for the shared native-control direction.
 *
 * Radix Themes stays isolated to this settings sample while the product keeps
 * its existing design primitives. Both built-in themes use the same control
 * composition, so this page tests whether a solid, dark adapter can serve the
 * neutral Dark palette and the warmer RPE palette without duplicating UI code.
 */
import { useState, type CSSProperties } from "react";
import {
  Badge,
  Button,
  Card,
  Dialog,
  DropdownMenu,
  Flex,
  Heading,
  Select,
  Separator,
  Switch,
  Text,
  TextField,
  Theme as RadixTheme,
  Tooltip,
} from "@radix-ui/themes";
import "@radix-ui/themes/styles.css";
import { getThemePackage } from "../../../core/theme/registry.ts";
import { resolveThemeColors } from "../../../core/theme/packages.ts";
import { useTranslation } from "../../../i18n/react.ts";
import type { SettingsPageContext } from "./settingsContributions.ts";
import { registerSettingsPage } from "./settingsContributions.ts";
import "./nativeControlsSpike.less";

type SpikeThemeId = "dark" | "rpe-classic";

interface SpikeThemeConfig {
  readonly id: SpikeThemeId;
  readonly accentColor: "blue" | "amber";
  readonly grayColor: "slate" | "mauve";
}

const SPIKE_THEMES: readonly SpikeThemeConfig[] = [
  { id: "dark", accentColor: "blue", grayColor: "slate" },
  { id: "rpe-classic", accentColor: "amber", grayColor: "mauve" },
];

/** Resolve one built-in package into the product token set used by the adapter. */
function spikeThemeStyle(themeId: SpikeThemeId): CSSProperties {
  const base = getThemePackage("dark")?.colors ?? {};
  const theme = getThemePackage(themeId);
  const colors = theme ? resolveThemeColors(base, theme.colors, theme.actionForeground) : base;
  return {
    ...Object.fromEntries(Object.entries(colors)),
    "--edge-control": colors["--input-border"],
    "--edge-divider": colors["--panel-border"],
    "--edge-emphasis": colors["--outline"],
  } as CSSProperties;
}

/** Normalize unknown package ids to the two built-in themes shown by the spike. */
function spikeThemeId(theme: string): SpikeThemeId {
  return theme === "rpe-classic" ? "rpe-classic" : "dark";
}

/** One interactive control board rendered with a single Radix theme adapter. */
function NativeControlsPanel({
  config,
  active,
  onUse,
}: {
  readonly config: SpikeThemeConfig;
  readonly active: boolean;
  readonly onUse: () => void;
}) {
  const { t, tRaw } = useTranslation();
  const [enabled, setEnabled] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [selectValue, setSelectValue] = useState("workspace");
  const [status, setStatus] = useState("ready");
  const title = tRaw(`settings.nativeControls.${config.id}.label`);
  const themeStyle = spikeThemeStyle(config.id);

  return (
    <Card className="redux-native-controls-panel" size="2" variant="surface">
      <RadixTheme
        className="redux-native-controls-radix-theme"
        style={themeStyle}
        appearance="dark"
        accentColor={config.accentColor}
        grayColor={config.grayColor}
        panelBackground="solid"
        radius="medium"
        scaling="100%"
        hasBackground={false}
      >
        <Flex direction="column" gap="4">
          <Flex align="center" justify="between" gap="3">
            <Flex direction="column" gap="1">
              <Text className="redux-native-controls-muted" size="1">
                {t("settings.nativeControls.kicker")}
              </Text>
              <Heading size="4" weight="medium">
                {title}
              </Heading>
            </Flex>
            <Badge variant={active ? "solid" : "soft"}>
              {active
                ? t("settings.nativeControls.active")
                : t("settings.nativeControls.available")}
            </Badge>
          </Flex>

          <Text className="redux-native-controls-muted" size="2">
            {tRaw(`settings.nativeControls.${config.id}.description`)}
          </Text>

          <Separator size="4" />

          <Flex wrap="wrap" gap="2" align="center">
            <Button variant="solid" onClick={() => setStatus("saved")}>
              {t("settings.nativeControls.primary")}
            </Button>
            <Button variant="surface" onClick={() => setStatus("queued")}>
              {t("settings.nativeControls.secondary")}
            </Button>
            <Tooltip content={t("settings.nativeControls.tooltip")}>
              <Button variant="ghost" aria-label={t("settings.nativeControls.tooltip")}>
                ···
              </Button>
            </Tooltip>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                <Button variant="outline">{t("settings.nativeControls.menu")}</Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content>
                <DropdownMenu.Label>{t("settings.nativeControls.menu")}</DropdownMenu.Label>
                <DropdownMenu.Item onSelect={() => setStatus("copied")}>
                  {t("settings.nativeControls.menuCopy")}
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => setStatus("exported")}>
                  {t("settings.nativeControls.menuExport")}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          </Flex>

          <Flex direction="column" gap="2">
            <Text as="label" size="2" weight="medium">
              {t("settings.nativeControls.field")}
              <TextField.Root
                className="redux-native-controls-field"
                aria-label={t("settings.nativeControls.field")}
                placeholder={t("settings.nativeControls.placeholder")}
                defaultValue={t("settings.nativeControls.fieldValue")}
              />
            </Text>
            <Select.Root value={selectValue} onValueChange={setSelectValue}>
              <Select.Trigger
                className="redux-native-controls-select"
                aria-label={t("settings.nativeControls.select")}
              />
              <Select.Content>
                <Select.Item value="workspace">
                  {t("settings.nativeControls.selectWorkspace")}
                </Select.Item>
                <Select.Item value="inspector">
                  {t("settings.nativeControls.selectInspector")}
                </Select.Item>
                <Select.Item value="timeline">
                  {t("settings.nativeControls.selectTimeline")}
                </Select.Item>
              </Select.Content>
            </Select.Root>
          </Flex>

          <Flex align="center" justify="between" gap="3">
            <Flex direction="column" gap="1">
              <Text size="2" weight="medium">
                {t("settings.nativeControls.toggle")}
              </Text>
              <Text className="redux-native-controls-muted" size="1">
                {t("settings.nativeControls.toggleDescription")}
              </Text>
            </Flex>
            <Switch
              checked={enabled}
              onCheckedChange={setEnabled}
              aria-label={t("settings.nativeControls.toggle")}
            />
          </Flex>

          <Flex align="center" justify="between" gap="3" className="redux-native-controls-footer">
            <Text className="redux-native-controls-muted" size="1">
              {t("settings.nativeControls.status", {
                value: tRaw(`settings.nativeControls.status.${status}`),
              })}
            </Text>
            <Flex gap="2">
              <Dialog.Root open={dialogOpen} onOpenChange={setDialogOpen}>
                <Dialog.Trigger>
                  <Button variant="surface">{t("settings.nativeControls.dialogOpen")}</Button>
                </Dialog.Trigger>
                <Dialog.Content>
                  <Dialog.Title>{t("settings.nativeControls.dialogTitle")}</Dialog.Title>
                  <Dialog.Description size="2" mb="4">
                    {t("settings.nativeControls.dialogDescription")}
                  </Dialog.Description>
                  <Flex justify="end" gap="2">
                    <Dialog.Close>
                      <Button variant="soft">{t("settings.nativeControls.dialogClose")}</Button>
                    </Dialog.Close>
                    <Dialog.Close>
                      <Button>{t("settings.nativeControls.primary")}</Button>
                    </Dialog.Close>
                  </Flex>
                </Dialog.Content>
              </Dialog.Root>
              <Button onClick={onUse}>{t("settings.nativeControls.useTheme")}</Button>
            </Flex>
          </Flex>
        </Flex>
      </RadixTheme>
    </Card>
  );
}

/** The paired Dark/RPE sample shown in Appearance → Display. */
export function NativeControlsSpike({ theme, setTheme }: SettingsPageContext) {
  const { t } = useTranslation();
  const active = spikeThemeId(theme);
  return (
    <section className="redux-native-controls-spike" aria-labelledby="native-controls-spike-title">
      <Flex direction="column" gap="1">
        <Heading id="native-controls-spike-title" size="3" weight="medium">
          {t("settings.nativeControls.title")}
        </Heading>
        <Text className="redux-native-controls-muted" size="2">
          {t("settings.nativeControls.description")}
        </Text>
      </Flex>
      <div className="redux-native-controls-grid">
        {SPIKE_THEMES.map((config) => (
          <NativeControlsPanel
            key={config.id}
            config={config}
            active={active === config.id}
            onUse={() => setTheme(config.id)}
          />
        ))}
      </div>
    </section>
  );
}

registerSettingsPage("appearance.display", {
  keywords: "settings.nativeControls.searchKeywords",
  searchText: () => ["Radix Themes", "solid dark controls", "RPE Classic"],
  component: NativeControlsSpike,
});
