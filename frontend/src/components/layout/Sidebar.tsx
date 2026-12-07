import { useEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent, ReactNode } from "react";
import {
  Archive,
  ArchiveRestore,
  Check,
  ChevronLeft,
  MessageSquare,
  MessageSquarePlus,
  MoreHorizontal,
  Pencil,
  Pin,
  Search,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import type { ConversationSummary } from "../../types/chat";
import { formatTime, groupConversationsByDate } from "../../lib/time";
import { Orb } from "../ui/Orb";
import { Button } from "../ui/Button";
import { IconButton } from "../ui/IconButton";

interface SidebarProps {
  conversations: ConversationSummary[];
  archivedConversations: ConversationSummary[];
  isLoadingHistory: boolean;
  activeId: string | null;
  collapsed: boolean;
  isLoadingArchived: boolean;
  archivedError: string | null;
  searchResults: { items: ConversationSummary[]; hasMore: boolean } | null;
  isSearching: boolean;
  searchError: string | null;
  onNewChat: () => void;
  onSelectChat: (id: string) => void;
  onOpenSettings: () => void;
  onExpandSidebar: () => void;
  onSearch: (query: string, includeArchived: boolean) => Promise<void>;
  onClearSearch: () => void;
  onLoadMoreSearch: () => Promise<void>;
  onLoadArchived: () => Promise<void>;
  onPin: (id: string, pinned: boolean) => Promise<void>;
  onRename: (id: string, title: string) => Promise<void>;
  onArchive: (id: string) => Promise<void>;
  onRestore: (id: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

interface ConversationRowProps {
  conversation: ConversationSummary;
  active: boolean;
  collapsed: boolean;
  archived: boolean;
  menuOpen: boolean;
  onSelect: () => void;
  onToggleMenu: () => void;
  onPin: () => void;
  onRename: () => void;
  onArchive: () => void;
  onRestore: () => void;
  onDelete: () => void;
}

function ConversationRow({
  conversation,
  active,
  collapsed,
  archived,
  menuOpen,
  onSelect,
  onToggleMenu,
  onPin,
  onRename,
  onArchive,
  onRestore,
  onDelete,
}: ConversationRowProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "Escape") {
      event.stopPropagation();
      onToggleMenu();
    }
  }

  return (
    <div className="group relative">
      <button
        type="button"
        onClick={onSelect}
        aria-current={active ? "page" : undefined}
        aria-label={collapsed ? conversation.title : undefined}
        title={collapsed ? conversation.title : undefined}
        className={`flex min-h-10 w-full items-center rounded-lg text-left transition-colors duration-fast focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${collapsed ? "justify-center px-0" : "gap-2 px-3 pr-10"} ${active ? "bg-raised text-ink" : "text-muted hover:bg-raised/60 hover:text-ink"}`}
      >
        {collapsed ? <MessageSquare size={16} aria-hidden="true" /> : (
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm">{conversation.title || "Untitled conversation"}</span>
            <span className="mt-0.5 block truncate text-[11px] text-faint">
              {formatTime(conversation.updatedAt)} · {conversation.messageCount} messages
            </span>
          </span>
        )}
      </button>
      <IconButton
        onClick={(event) => { event.stopPropagation(); onToggleMenu(); }}
        label={`Actions for ${conversation.title || "conversation"}`}
        title="Conversation actions"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        className={`absolute right-1 top-0.5 h-9 w-9 ${collapsed ? "right-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"}`}
        icon={<MoreHorizontal size={17} aria-hidden="true" />}
      />
      {menuOpen && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={`Actions for ${conversation.title || "conversation"}`}
          onKeyDown={handleMenuKeyDown}
          className={`absolute z-30 top-9 w-44 rounded-xl border border-hairline bg-surface p-1.5 shadow-overlay ${collapsed ? "left-12" : "right-1"}`}
        >
          <MenuAction icon={<Pin size={14} />} onClick={onPin} label={conversation.pinned ? "Unpin" : "Pin"} />
          <MenuAction icon={<Pencil size={14} />} onClick={onRename} label="Rename" />
          {archived
            ? <MenuAction icon={<ArchiveRestore size={14} />} onClick={onRestore} label="Restore" />
            : <MenuAction icon={<Archive size={14} />} onClick={onArchive} label="Archive" />}
          <MenuAction icon={<Trash2 size={14} />} onClick={onDelete} label="Delete…" danger />
        </div>
      )}
    </div>
  );
}

function MenuAction({
  icon,
  label,
  onClick,
  danger = false,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={`flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${danger ? "text-error hover:bg-error/10" : "text-muted hover:bg-raised hover:text-ink"}`}
    >
      {icon}
      {label}
    </button>
  );
}

/** Navigation rail for branding, searchable history, and conversation actions. */
export function Sidebar({
  conversations,
  archivedConversations,
  isLoadingHistory,
  activeId,
  collapsed,
  isLoadingArchived,
  archivedError,
  searchResults,
  isSearching,
  searchError,
  onNewChat,
  onSelectChat,
  onOpenSettings,
  onExpandSidebar,
  onSearch,
  onClearSearch,
  onLoadMoreSearch,
  onLoadArchived,
  onPin,
  onRename,
  onArchive,
  onRestore,
  onDelete,
}: SidebarProps) {
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<ConversationSummary | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ConversationSummary | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isDebouncingSearch, setIsDebouncingSearch] = useState(false);
  const renameInput = useRef<HTMLInputElement>(null);
  const deleteCancel = useRef<HTMLButtonElement>(null);
  const searchHandler = useRef(onSearch);
  const clearSearchHandler = useRef(onClearSearch);
  searchHandler.current = onSearch;
  clearSearchHandler.current = onClearSearch;

  const isSearchingHistory = query.trim().length > 0;
  const filteredSearchResults = searchResults?.items.filter((item) => item.archived === archivedOpen) ?? [];
  const pinned = conversations.filter((item) => item.pinned && !item.archived)
    .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
  const recentGroups = groupConversationsByDate(
    conversations.filter((item) => !item.pinned && !item.archived),
  );

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setIsDebouncingSearch(false);
      clearSearchHandler.current();
      return;
    }
    clearSearchHandler.current();
    setIsDebouncingSearch(true);
    const timeout = window.setTimeout(() => {
      setIsDebouncingSearch(false);
      void searchHandler.current(trimmed, archivedOpen);
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [query, archivedOpen]);

  useEffect(() => {
    if (renaming) renameInput.current?.focus();
  }, [renaming]);

  useEffect(() => {
    if (confirmDelete) deleteCancel.current?.focus();
  }, [confirmDelete]);

  async function runAction(action: () => Promise<void>): Promise<void> {
    setActionError(null);
    setOpenMenuId(null);
    try {
      await action();
    } catch (error: unknown) {
      console.warn("TIA: conversation action failed.", error);
      setActionError("That conversation action failed. Check the backend and try again.");
    }
  }

  function startRename(conversation: ConversationSummary): void {
    setOpenMenuId(null);
    setRenameError(null);
    setRenameValue(conversation.title);
    setRenaming(conversation);
  }

  async function saveRename(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const title = renameValue.trim();
    if (!title) {
      setRenameError("Enter a title before saving.");
      return;
    }
    if (title.length > 200) {
      setRenameError("Titles must be 200 characters or fewer.");
      return;
    }
    if (!renaming) return;
    try {
      await onRename(renaming.id, title);
      setRenaming(null);
      setRenameError(null);
    } catch (error: unknown) {
      console.warn("TIA: conversation rename failed.", error);
      setRenameError("Could not rename this conversation. Try again.");
    }
  }

  async function deleteConfirmed(): Promise<void> {
    if (!confirmDelete) return;
    try {
      await onDelete(confirmDelete.id);
      setConfirmDelete(null);
    } catch (error: unknown) {
      console.warn("TIA: conversation deletion failed.", error);
      setActionError("Could not delete this conversation. Try again.");
    }
  }

  function renderRow(conversation: ConversationSummary, isArchived: boolean) {
    return (
      <ConversationRow
        key={conversation.id}
        conversation={conversation}
        active={conversation.id === activeId}
        collapsed={collapsed}
        archived={isArchived}
        menuOpen={openMenuId === conversation.id}
        onSelect={() => { setOpenMenuId(null); onSelectChat(conversation.id); }}
        onToggleMenu={() => setOpenMenuId((current) => current === conversation.id ? null : conversation.id)}
        onPin={() => void runAction(() => onPin(conversation.id, !conversation.pinned))}
        onRename={() => startRename(conversation)}
        onArchive={() => void runAction(() => onArchive(conversation.id))}
        onRestore={() => void runAction(() => onRestore(conversation.id))}
        onDelete={() => { setOpenMenuId(null); setConfirmDelete(conversation); }}
      />
    );
  }

  function renderHistory(): React.ReactNode {
    if (isSearchingHistory) {
      if (isSearching || isDebouncingSearch) return <p className="px-3 py-3 text-xs text-faint" role="status">Searching conversations…</p>;
      if (searchError) return <p className="px-3 py-3 text-xs text-error" role="alert">{searchError}</p>;
      if (searchResults === null) return null;
      if (filteredSearchResults.length === 0) {
        const archivedPageNote = archivedOpen && searchResults.items.length > 0
          ? "Active and archived matches share the backend result page. Use Load more to continue; the backend does not yet support archived-only search."
          : archivedOpen
            ? "No archived matches in the returned page. The backend does not yet support archived-only search."
            : "No matching conversations.";
        return (
          <div>
            <p className="px-3 py-3 text-xs text-faint">{archivedPageNote}</p>
            {searchResults.hasMore && <Button size="small" onClick={() => void onLoadMoreSearch()} className="mx-2 mb-2 w-[calc(100%-1rem)]">Load more results</Button>}
          </div>
        );
      }
      return (
        <div className="space-y-1">
          {filteredSearchResults.map((item) => renderRow(item, item.archived))}
          {searchResults.hasMore && <Button size="small" disabled={isSearching} onClick={() => void onLoadMoreSearch()} className="mt-2 w-full">{isSearching ? "Loading…" : "Load more results"}</Button>}
          {archivedOpen && searchResults.hasMore && <p className="px-2 text-[10px] leading-relaxed text-faint">Archived results may appear on later pages because the backend currently paginates active and archived matches together.</p>}
        </div>
      );
    }

    if (archivedOpen) {
      if (isLoadingArchived) return <p className="px-3 py-3 text-xs text-faint" role="status">Loading archived conversations…</p>;
      if (archivedError) return <p className="px-3 py-3 text-xs text-error" role="alert">{archivedError}</p>;
      if (!archivedConversations.length) return <p className="px-3 py-3 text-xs text-faint">No archived conversations.</p>;
      return <div className="space-y-1">{archivedConversations.map((item) => renderRow(item, true))}</div>;
    }

    if (isLoadingHistory && conversations.length === 0) {
      return (
        <div className="space-y-2 px-1 py-2" role="status" aria-label="Loading conversation history">
          <div aria-hidden="true" className="h-10 animate-pulse rounded-lg bg-raised/60" />
          {!collapsed && <div aria-hidden="true" className="h-10 animate-pulse rounded-lg bg-raised/40" />}
          {!collapsed && <div aria-hidden="true" className="h-10 animate-pulse rounded-lg bg-raised/30" />}
        </div>
      );
    }
    if (conversations.length === 0) {
      return !collapsed && <p className="px-2 py-3 text-xs leading-relaxed text-faint">No conversations yet. Start a new chat.</p>;
    }
    return (
      <>
        {pinned.length > 0 && (
          <section aria-label="Pinned conversations">
            {!collapsed && <h3 className="px-3 pb-1 pt-2 text-[10px] font-semibold tracking-wider text-faint uppercase">Pinned</h3>}
            <div className="space-y-1">{pinned.map((item) => renderRow(item, false))}</div>
          </section>
        )}
        {recentGroups.map((group) => (
          <section key={group.label} aria-label={group.label}>
            {!collapsed && <h3 className="px-3 pb-1 pt-3 text-[10px] font-semibold tracking-wider text-faint uppercase">{group.label}</h3>}
            <div className="space-y-1">{group.conversations.map((item) => renderRow(item, false))}</div>
          </section>
        ))}
      </>
    );
  }

  return (
    <aside
      id="tia-sidebar"
      className={`relative flex h-full shrink-0 flex-col border-r border-hairline bg-deep transition-[width] duration-normal ease-standard ${collapsed ? "w-16" : "w-64"}`}
      aria-label="Main sidebar"
    >
      <div className={`flex min-h-16 items-center ${collapsed ? "justify-center px-2" : "gap-3 px-4"}`}>
        <Orb size={36} />
        {!collapsed && <div className="min-w-0"><div className="text-[15px] font-bold text-ink">TIA</div><div className="truncate text-[11px] text-faint">Personal AI Desktop Agent</div></div>}
        {collapsed && <span className="sr-only">TIA</span>}
      </div>

      <div className={collapsed ? "px-2" : "px-3"}>
        <Button onClick={onNewChat} variant="accent" aria-label="New chat" title={collapsed ? "New chat" : undefined} className={`w-full font-semibold ${collapsed ? "px-0" : "justify-start"}`}>
          <MessageSquarePlus size={16} aria-hidden="true" />{!collapsed && "New Chat"}
        </Button>
      </div>

      {collapsed && (
        <div className="px-2 pt-2">
          <IconButton onClick={onExpandSidebar} label="Expand sidebar to search conversations" title="Search conversations" className="w-full" icon={<Search size={16} aria-hidden="true" />} />
        </div>
      )}

      {!collapsed && !archivedOpen && <h2 className="mt-5 px-4 text-[11px] font-semibold tracking-wider text-faint uppercase">Conversation History</h2>}
      {!collapsed && (
        <div className="px-3 pt-3">
          <label className="flex min-h-9 items-center gap-2 rounded-lg border border-hairline bg-surface px-2.5 text-faint focus-within:border-accent/45">
            <Search size={14} aria-hidden="true" />
            <input
              value={query}
              onChange={(event) => { setQuery(event.target.value); setIsDebouncingSearch(Boolean(event.target.value.trim())); }}
              placeholder="Search conversations"
              aria-label="Search conversations"
              className="min-w-0 flex-1 bg-transparent text-xs text-ink outline-none placeholder:text-faint"
            />
            {query && <IconButton onClick={() => setQuery("")} label="Clear search" className="h-6 w-6" icon={<X size={13} />} />}
          </label>
        </div>
      )}
      {archivedOpen && !collapsed && (
        <div className="flex items-center justify-between px-3 pt-3">
          <h2 className="text-[11px] font-semibold tracking-wider text-faint uppercase">Archived</h2>
          <IconButton onClick={() => { setArchivedOpen(false); setQuery(""); }} label="Back to recent conversations" icon={<ChevronLeft size={15} />} className="h-7 w-7" />
        </div>
      )}

      <nav className="mt-2 min-h-0 flex-1 space-y-2 overflow-y-auto px-2 pb-3" aria-label={archivedOpen ? "Archived conversations" : "Conversation history"}>
        {actionError && !collapsed && <p className="px-2 text-xs text-error" role="alert">{actionError}</p>}
        {renderHistory()}
      </nav>

      <div className={`border-t border-hairline py-3 ${collapsed ? "px-2" : "px-3"}`}>
        <Button
          onClick={() => {
            setOpenMenuId(null);
            const next = !archivedOpen;
            setArchivedOpen(next);
            if (next) void onLoadArchived();
            setQuery("");
          }}
          variant="subtle"
          aria-label={archivedOpen ? "Recent conversations" : "Archived conversations"}
          title={collapsed ? (archivedOpen ? "Recent conversations" : "Archived conversations") : undefined}
          className={`w-full ${collapsed ? "px-0" : "justify-start"}`}
        >
          {archivedOpen ? <ChevronLeft size={16} aria-hidden="true" /> : <Archive size={16} aria-hidden="true" />}
          {!collapsed && (archivedOpen ? "Recent Chats" : "Archived")}
        </Button>
        {archivedOpen && archivedError && <Button size="small" onClick={() => void onLoadArchived()} className="mt-1 w-full">Retry archived history</Button>}
        <Button onClick={onOpenSettings} variant="subtle" aria-label="Settings" title={collapsed ? "Settings" : undefined} className={`mt-1 w-full ${collapsed ? "px-0" : "justify-start"}`}>
          <Settings size={16} aria-hidden="true" />{!collapsed && "Settings"}
        </Button>
        {!collapsed && <p className="mt-3 px-3 text-[11px] text-faint">v0.1.0 · Local &amp; private</p>}
      </div>

      {renaming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-abyss/70 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setRenaming(null); }} onKeyDown={(event) => { if (event.key === "Escape") setRenaming(null); }}>
          <form role="dialog" aria-modal="true" aria-labelledby="rename-conversation-title" onSubmit={(event) => void saveRename(event)} className="w-full max-w-sm rounded-2xl border border-hairline bg-surface p-5 shadow-overlay">
            <h2 id="rename-conversation-title" className="text-sm font-semibold text-ink">Rename conversation</h2>
            <label htmlFor="conversation-title-input" className="mt-4 block text-xs text-muted">Title</label>
            <input ref={renameInput} id="conversation-title-input" value={renameValue} maxLength={200} onChange={(event) => setRenameValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setRenaming(null); }} className="mt-1.5 min-h-10 w-full rounded-lg border border-hairline bg-deep px-3 text-sm text-ink outline-none focus:border-accent/50" />
            {renameError && <p className="mt-2 text-xs text-error" role="alert">{renameError}</p>}
            <div className="mt-4 flex justify-end gap-2"><Button size="small" onClick={() => setRenaming(null)}>Cancel</Button><Button size="small" variant="primary" type="submit"><Check size={14} />Save</Button></div>
          </form>
        </div>
      )}

      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-abyss/70 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setConfirmDelete(null); }} onKeyDown={(event) => { if (event.key === "Escape") setConfirmDelete(null); }}>
          <div role="alertdialog" aria-modal="true" aria-labelledby="delete-conversation-title" aria-describedby="delete-conversation-description" className="w-full max-w-sm rounded-2xl border border-hairline bg-surface p-5 shadow-overlay">
            <h2 id="delete-conversation-title" className="text-sm font-semibold text-ink">Delete conversation?</h2>
            <p id="delete-conversation-description" className="mt-2 text-xs leading-relaxed text-muted">“{confirmDelete.title || "Untitled conversation"}” and its messages will be permanently deleted. This cannot be undone.</p>
            {actionError && <p className="mt-2 text-xs text-error" role="alert">{actionError}</p>}
            <div className="mt-4 flex justify-end gap-2"><Button ref={deleteCancel} size="small" onClick={() => setConfirmDelete(null)}>Cancel</Button><Button size="small" variant="danger" onClick={() => void deleteConfirmed()}><Trash2 size={14} />Delete permanently</Button></div>
          </div>
        </div>
      )}
    </aside>
  );
}
