import { useProjectAddress } from "@/client/lib/use-project-address";
import { ReminderBell } from "@/client/features/reminders/ReminderBell";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import type { LinkOptions } from "@tanstack/react-router";
import { useEffect, useState, type ComponentType } from "react";
import {
  CreditCard,
  LayoutGrid,
  LogOut,
  MessageCircle,
  Settings,
  User,
  X,
} from "lucide-react";
import { ModuleSwitcher } from "@/client/components/ModuleSwitcher";
import { getModuleNavGroups } from "@/client/navigation/moduleItems";
import {
  getConnectNavGroup,
  getDemoOverviewNavItem,
  getProjectNavGroups,
} from "@/client/navigation/items";
import { ProjectSwitcher } from "@/client/features/projects/ProjectSwitcher";
import { SamSidebarPanel } from "@/client/features/sam/SamSidebarPanel";
import { useWorkspaceAccess } from "@/client/features/team/workspaceAccess";
import { ThemePreferenceMenuItems } from "@/client/components/ThemePreferenceMenuItems";
import { closeDropdown } from "@/client/lib/dropdown";
import { signOutAndRedirect, useSession } from "@/lib/auth-client";
import { isHostedClientAuthMode, isUserClientAuthMode } from "@/lib/auth-mode";
import { BILLING_ROUTE } from "@/shared/billing";

interface SidebarProps {
  projectId: string | null;
  onNavigate?: () => void;
  onClose?: () => void;
}

const navItemBaseClass =
  "relative flex items-center gap-2.5 rounded-md px-3 py-1.5 text-sm text-base-content/70";

// Hover uses a lighter tint than the active background (bg-base-300/50) so a
// hovered item next to the active one stays visually distinct instead of
// merging into a single block.
const navItemClass = `${navItemBaseClass} transition-colors hover:bg-base-300/30 hover:text-base-content`;

const navItemActiveProps = {
  // Keep the active tint on hover so the active item does not fall back to the
  // lighter hover background of navItemClass.
  className:
    "bg-base-300/50 hover:bg-base-300/50 font-medium text-base-content",
};

function SidebarNavLink({
  icon: Icon,
  label,
  onNavigate,
  linkProps,
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  onNavigate?: () => void;
  linkProps: LinkOptions;
}) {
  return (
    <Link
      onClick={onNavigate}
      activeOptions={{ exact: false, includeSearch: false }}
      {...linkProps}
      className={`sidebar-motion-link ${navItemClass}`}
      activeProps={navItemActiveProps}
    >
      {({ isActive }: { isActive: boolean }) => (
        <>
          {isActive ? (
            <div className="absolute left-0 top-1 bottom-1 w-[3px] rounded-r-full bg-primary" />
          ) : null}
          <Icon className="h-4 w-4 shrink-0" />
          <span className="truncate">{label}</span>
        </>
      )}
    </Link>
  );
}

export function Sidebar({ projectId, onNavigate, onClose }: SidebarProps) {
  const connectNavGroup = getConnectNavGroup(projectId ?? "");
  const demoOverviewNavItem = getDemoOverviewNavItem(projectId ?? "");
  const navigate = useNavigate();
  const location = useLocation();
  const onSamRoute = location.pathname.includes("/sam");

  // Inside a module the sidebar belongs to that module: its own sections
  // replace the SEO navigation, with one row back out. Stacking a module's
  // sections into a single page is what left it cramped beside empty width.
  // A quote page belongs to the CRM, so it keeps the CRM sidebar.
  const pathModule = location.pathname.match(
    /^\/p\/[^/]+\/modules\/([^/]+)/,
  )?.[1];
  const moduleKey = pathModule === "quotes" ? "crm" : pathModule;
  const moduleNavGroups = moduleKey
    ? getModuleNavGroups(moduleKey, projectId ?? "")
    : [];
  const inModule = moduleNavGroups.length > 0;

  // A client sees their own business, not the wiring behind it: the MCP
  // connection is the agency's tool and only prompts a support call here.
  const { data: access } = useWorkspaceAccess();
  const connectGroup = {
    ...connectNavGroup,
    items: [
      ...(access?.isClientLogin && access.demoData
        ? [demoOverviewNavItem]
        : []),
      ...connectNavGroup.items.filter((item) => item.to !== "/p/$projectId/ai"),
    ],
  };
  const navGroups = inModule
    ? moduleNavGroups
    : [
        ...(projectId
          ? getProjectNavGroups(projectId, access?.isClientLogin === false)
          : []),
        connectGroup,
      ];

  // PostHog-style sidebar tabs: Browse shows the regular nav, Chat shows the
  // SAM chat history. The tab is view state (switching to Browse leaves the
  // conversation open in the content panel), but the route wins: landing on
  // /sam selects Chat, navigating anywhere else flips back to Browse.
  const [view, setView] = useState<"browse" | "chat">(
    onSamRoute ? "chat" : "browse",
  );
  useEffect(() => {
    setView(onSamRoute ? "chat" : "browse");
  }, [onSamRoute]);

  const openChat = () => {
    setView("chat");
    if (!projectId) return;
    if (!onSamRoute) {
      void navigate({
        to: "/p/$projectId/sam",
        params: { projectId },
        search: {},
      });
      onNavigate?.();
    }
  };

  // Coming back from Chat, land on the dashboard rather than leaving the
  // conversation filling the content panel next to a Browse nav.
  const openBrowse = () => {
    setView("browse");
    if (!projectId || !onSamRoute) return;
    void navigate({ to: "/p/$projectId", params: { projectId } });
    onNavigate?.();
  };

  return (
    <div
      data-project-sidebar=""
      className="flex h-full w-60 flex-col bg-base-200"
    >
      <div className="flex items-center justify-between px-4 pb-2 pt-3">
        <Link
          to="/"
          onClick={onNavigate}
          className="flex min-w-0 items-center gap-2 text-base font-semibold text-base-content"
        >
          <img
            src="/digital-urgency-logo.png"
            alt=""
            className="size-7 shrink-0 object-contain"
          />
          <span className="truncate">Digital Urgency</span>
        </Link>
        <ReminderBell onNavigate={onNavigate} />
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            className="btn btn-ghost btn-sm btn-circle"
            aria-label="Close sidebar"
          >
            <X className="h-5 w-5" />
          </button>
        ) : null}
      </div>

      {/* The project switcher keeps its place on every page, module pages
          included: it is the one control that says which client you are
          looking at, and inside CRM or WhatsApp is exactly where that matters.
          It used to be replaced by the module switcher there, so changing
          client meant leaving the module and coming back. */}
      <div className="px-3 pb-1">
        <ProjectSwitcher
          activeProjectId={projectId}
          onCloseDrawer={onNavigate}
        />
      </div>

      {inModule && moduleKey ? (
        <div className="px-2 pb-1">
          <ModuleSwitcher moduleKey={moduleKey} onNavigate={onNavigate} />
        </div>
      ) : null}

      {projectId && !inModule ? (
        // Same underline tab idiom as the in-page tab strips (e.g. Domain
        // Overview's Top Keywords / Top Pages).
        <div className="px-3 pb-1">
          <div role="tablist" className="tabs tabs-border w-full">
            <SidebarViewTab
              icon={LayoutGrid}
              label="Browse"
              active={view === "browse"}
              onClick={openBrowse}
            />
            <SidebarViewTab
              icon={MessageCircle}
              label="Chat"
              active={view === "chat"}
              onClick={openChat}
            />
          </div>
        </div>
      ) : null}

      {view === "chat" && projectId && !inModule ? (
        <SamSidebarPanel projectId={projectId} onNavigate={onNavigate} />
      ) : (
        <nav className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {navGroups.map((group) => (
            <div key={group.label} className="mb-1">
              <div
                data-nav-heading=""
                className="px-3 pb-1 pt-3 text-xs font-semibold uppercase tracking-wider text-base-content/40"
              >
                {group.label}
              </div>
              {group.items.map((item) => {
                const { icon, label, ...linkProps } = item;
                return (
                  <SidebarNavLink
                    key={linkProps.to}
                    icon={icon}
                    label={label}
                    onNavigate={onNavigate}
                    linkProps={linkProps}
                  />
                );
              })}
            </div>
          ))}
        </nav>
      )}

      <SidebarFooter onNavigate={onNavigate} />
    </div>
  );
}

function SidebarViewTab({
  icon: Icon,
  label,
  active,
  onClick,
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`tab flex-1 gap-1.5 ${active ? "tab-active" : ""}`}
    >
      <Icon className="size-4" />
      {label}
    </button>
  );
}

function SidebarFooter({ onNavigate }: { onNavigate?: () => void }) {
  const workspaceProjectAddress = useProjectAddress();

  const { data: session } = useSession();
  // Billing is hosted-only: self-hosted deployments have no subscription.
  const isHostedMode = isHostedClientAuthMode();
  // Signing out is not. Self-hosted has real accounts with real passwords, and
  // gating the way out on hosted mode left those deployments with no way to
  // leave the session at all.
  const hasUserAccounts = isUserClientAuthMode();
  const email = session?.user?.email;

  const closeMenu = () => {
    closeDropdown();
    onNavigate?.();
  };

  return (
    <div className="shrink-0 border-t border-base-300 px-2 py-2 pb-safe">
      {email ? (
        <div className="dropdown dropdown-top w-full">
          <button
            type="button"
            tabIndex={0}
            className={`${navItemClass} w-full`}
            aria-label="Open account menu"
          >
            <User className="h-4 w-4 shrink-0" />
            <span className="truncate" data-ph-mask>
              {email}
            </span>
          </button>
          <ul
            tabIndex={0}
            className="dropdown-content z-30 menu mb-1 w-56 rounded-box border border-base-300 bg-base-100 p-2 shadow-lg"
          >
            <li>
              <Link
                to="/p/$projectId/workspace-settings"
                params={{ projectId: workspaceProjectAddress }}
                onClick={closeMenu}
              >
                <Settings className="h-4 w-4" />
                Settings
              </Link>
            </li>
            {isHostedMode ? (
              <li>
                <Link to={BILLING_ROUTE} onClick={closeMenu}>
                  <CreditCard className="h-4 w-4" />
                  Billing
                </Link>
              </li>
            ) : null}
            <ThemePreferenceMenuItems />
            {hasUserAccounts ? (
              <>
                <li
                  aria-hidden
                  className="pointer-events-none my-1 h-px bg-base-300 p-0"
                />
                <li>
                  <button
                    type="button"
                    className="text-error"
                    onClick={() => signOutAndRedirect()}
                  >
                    <LogOut className="h-4 w-4" />
                    Sign out
                  </button>
                </li>
              </>
            ) : null}
          </ul>
        </div>
      ) : (
        <SidebarNavLink
          icon={Settings}
          label="Settings"
          onNavigate={onNavigate}
          linkProps={{
            params: { projectId: workspaceProjectAddress },
            to: "/p/$projectId/workspace-settings",
          }}
        />
      )}
    </div>
  );
}
