import {
  memo,
  useDeferredValue,
  useMemo,
  useState,
} from "react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useNotes, type Note } from "../store/useNotes";
import { supabase } from "../lib/supabase";
import { calcDropPosition, compareNotes } from "../utils/sortNotes";
import {
  groupNotes,
  normalizeCategoryKey,
  type NoteFolderGroup,
} from "../utils/groupNotes";

interface SidebarProps {
  currentTab: "editor" | "graph";
  onChangeTab: (tab: "editor" | "graph") => void;
  onCloseMobileMenu?: () => void;
}

function SortableNoteRow({
  id,
  disabled,
  children,
}: {
  id: string;
  disabled: boolean;
  children: React.ReactNode;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`flex items-center gap-1 ${isDragging ? "opacity-60 z-10" : ""}`}
    >
      {!disabled && (
        <button
          type="button"
          aria-label="Переместить заметку"
          onClick={(e) => e.stopPropagation()}
          className="px-1 py-2 text-slate-300 hover:text-slate-500 cursor-grab active:cursor-grabbing touch-none shrink-0"
          {...attributes}
          {...listeners}
        >
          ⋮⋮
        </button>
      )}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export const Sidebar = memo(function Sidebar({
  currentTab,
  onChangeTab,
  onCloseMobileMenu,
}: SidebarProps) {
  const notes = useNotes((state) => state.notes);
  const deleteNote = useNotes((state) => state.deleteNote);
  const activeNodeId = useNotes((state) => state.activeNoteId);
  const setActiveNoteId = useNotes((state) => state.setActiveNoteId);
  const createNote = useNotes((state) => state.createNote) as (
    category?: string | null,
  ) => void;
  const reorderNote = useNotes((state) => state.reorderNote);
  const setNoteCategory = useNotes((state) => state.setNoteCategory);
  const isLoadingNotes = useNotes((state) => state.isLoadingNotes);

  const [copied, setCopied] = useState("");
  const [pendingDeleteNoteId, setPendingDeleteNoteId] = useState<string | null>(
    null,
  );
  const [searchQuery, setSearchQuery] = useState("");
  const deferredQuery = useDeferredValue(searchQuery);

  const [draftFolders, setDraftFolders] = useState<string[]>([]);
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [folderError, setFolderError] = useState("");
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(
    () => new Set(),
  );

  const isSearchActive = searchQuery.trim().length > 0;

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
  );

  const filteredNotes = useMemo(() => {
    const query = deferredQuery.trim().toLowerCase();
    const list = query.length
      ? notes.filter(
          (note) =>
            note.title.toLowerCase().includes(query) ||
            note.content.toLowerCase().includes(query),
        )
      : [...notes];

    return list.sort(compareNotes);
  }, [notes, deferredQuery]);

  const grouped = useMemo(
    () => groupNotes(filteredNotes, draftFolders, isSearchActive),
    [filteredNotes, draftFolders, isSearchActive],
  );

  const allFolderOptions = useMemo(
    () => groupNotes(notes, draftFolders, false).folders,
    [notes, draftFolders],
  );

  const canonicalFolderNameByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const folder of allFolderOptions) {
      map.set(normalizeCategoryKey(folder.name), folder.name);
    }
    return map;
  }, [allFolderOptions]);

  const totalCountByFolderKey = useMemo(() => {
    const map = new Map<string, number>();
    for (const folder of allFolderOptions) {
      map.set(normalizeCategoryKey(folder.name), folder.notes.length);
    }
    return map;
  }, [allFolderOptions]);

  function handleDragEnd(event: DragEndEvent): void {
    if (isSearchActive) return;

    const activeId = String(event.active.id);
    const overId = event.over ? String(event.over.id) : null;
    if (!overId || activeId === overId) return;

    const activeNote = filteredNotes.find((note) => note.id === activeId);
    const overNote = filteredNotes.find((note) => note.id === overId);
    if (!activeNote || !overNote) return;

    const activeKey = normalizeCategoryKey(activeNote.category);
    const overKey = normalizeCategoryKey(overNote.category);
    if (activeKey !== overKey) return;

    const containerNotes =
      activeKey === ""
        ? grouped.rootNotes
        : (grouped.folders.find(
            (folder) => normalizeCategoryKey(folder.name) === activeKey,
          )?.notes ?? []);

    const newPosition = calcDropPosition(containerNotes, activeId, overId);
    if (newPosition === null) return;

    void reorderNote(activeId, newPosition);
  }

  async function handleCopyNoteId(
    event: React.MouseEvent<HTMLButtonElement, MouseEvent>,
    id: string,
  ): Promise<void> {
    event.stopPropagation();
    await navigator.clipboard.writeText(id);
    setCopied(id);
    setTimeout(() => setCopied(""), 1500);
  }

  function handleRequestRemoveNote(
    event: React.MouseEvent<HTMLButtonElement, MouseEvent>,
    id: string,
  ): void {
    event.stopPropagation();
    setPendingDeleteNoteId(id);
  }

  function handleConfirmRemoveNote(
    event: React.MouseEvent<HTMLButtonElement, MouseEvent>,
    id: string,
  ): void {
    event.stopPropagation();
    setPendingDeleteNoteId((prev) => (prev === id ? null : prev));
    deleteNote(id);
  }

  function handleCancelRemoveNote(
    event: React.MouseEvent<HTMLButtonElement, MouseEvent>,
  ): void {
    event.stopPropagation();
    setPendingDeleteNoteId(null);
  }

  function handleClickEditor(): void {
    onChangeTab("editor");
    onCloseMobileMenu?.();
  }

  function handleClickGraph(): void {
    onChangeTab("graph");
    onCloseMobileMenu?.();
  }

  function handleNoteClick(
    event: React.MouseEvent<HTMLDivElement, MouseEvent>,
    id: string,
  ): void {
    event.stopPropagation();
    setPendingDeleteNoteId(null);
    setActiveNoteId(id);
    onChangeTab("editor");
    onCloseMobileMenu?.();
  }

  function handleCreate(category: string | null = null): void {
    if (category) {
      const key = normalizeCategoryKey(category);
      setCollapsedFolders((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
    setPendingDeleteNoteId(null);
    onChangeTab("editor");
    createNote(category);
    onCloseMobileMenu?.();
  }

  function handleOpenCreateFolder(): void {
    setIsCreatingFolder(true);
    setNewFolderName("");
    setFolderError("");
  }

  function handleCancelCreateFolder(): void {
    setIsCreatingFolder(false);
    setNewFolderName("");
    setFolderError("");
  }

  function handleSubmitCreateFolder(e: React.FormEvent): void {
    e.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed) {
      setFolderError("Введите название папки");
      return;
    }
    if (trimmed.includes("/")) {
      setFolderError("Символ / пока не поддерживается");
      return;
    }

    const key = normalizeCategoryKey(trimmed);
    if (!canonicalFolderNameByKey.has(key)) {
      setDraftFolders((prev) => [...prev, trimmed]);
    }

    setCollapsedFolders((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });

    setIsCreatingFolder(false);
    setNewFolderName("");
    setFolderError("");
  }

  function handleRemoveEmptyFolder(folderName: string): void {
    const key = normalizeCategoryKey(folderName);
    setDraftFolders((prev) =>
      prev.filter((name) => normalizeCategoryKey(name) !== key),
    );
    setCollapsedFolders((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  }

  function handleToggleFolder(folderName: string): void {
    const key = normalizeCategoryKey(folderName);
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }

  function handleCategoryChange(note: Note, rawValue: string): void {
    const nextCategory = rawValue.trim() || null;
    if (
      normalizeCategoryKey(note.category) ===
      normalizeCategoryKey(nextCategory)
    ) {
      return;
    }
    void setNoteCategory(note.id, nextCategory);
  }

  async function handleLogout() {
    await supabase.auth.signOut();
  }

  function handleQueryChange(e: React.ChangeEvent<HTMLInputElement>): void {
    setSearchQuery(e.target.value);
  }

  function handleQueryReset(): void {
    setSearchQuery("");
  }

  function renderNoteCard(note: Note) {
    const noteKey = normalizeCategoryKey(note.category);
    const selectValue = noteKey
      ? (canonicalFolderNameByKey.get(noteKey) ?? note.category ?? "")
      : "";
    const isConfirmingDelete = pendingDeleteNoteId === note.id;

    return (
      <SortableNoteRow
        key={note.id}
        id={note.id}
        disabled={isSearchActive || isConfirmingDelete}
      >
        <div
          className={`group flex items-center justify-between p-2.5 rounded-xl border cursor-pointer transition-colors ${
            isConfirmingDelete
              ? "bg-red-50/70 border-red-200"
              : activeNodeId === note.id
                ? "bg-indigo-50/80 border-indigo-200"
                : "border-transparent hover:bg-slate-50"
          }`}
          data-note-id={note.id}
          onClick={(e) => handleNoteClick(e, note.id)}
        >
          <div className="min-w-0 flex-1 pr-2">
            <div className="text-sm font-medium text-slate-800 truncate">
              {note.title || "Без названия"}
            </div>
            {isConfirmingDelete ? (
              <div className="mt-1 text-[11px] text-red-600">
                Удалить заметку?
              </div>
            ) : (
              <div className="mt-1 flex items-center gap-2">
                <span className="text-[11px] font-mono text-slate-400 truncate">
                  ID: {note.id}
                </span>
                <select
                  aria-label="Папка заметки"
                  value={selectValue}
                  onClick={(e) => e.stopPropagation()}
                  onPointerDown={(e) => e.stopPropagation()}
                  onChange={(e) => handleCategoryChange(note, e.target.value)}
                  className="max-w-[120px] text-[11px] bg-slate-100 text-slate-600 rounded px-1.5 py-0.5 border border-transparent focus:border-indigo-300 focus:bg-white focus:outline-none shrink-0"
                >
                  <option value="">Без папки</option>
                  {allFolderOptions.map((folder: NoteFolderGroup) => (
                    <option key={folder.name} value={folder.name}>
                      {folder.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {isConfirmingDelete ? (
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => handleConfirmRemoveNote(e, note.id)}
                className="px-2 py-1 text-[11px] font-medium bg-red-600 hover:bg-red-700 text-white rounded-lg transition-colors cursor-pointer"
              >
                Удалить
              </button>
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={handleCancelRemoveNote}
                className="px-2 py-1 text-[11px] font-medium bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 rounded-lg transition-colors cursor-pointer"
              >
                Отмена
              </button>
            </div>
          ) : (
            <div className="flex items-center space-x-1 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity shrink-0">
              {copied !== note.id ? (
                <button
                  type="button"
                  title="Скопировать ID для ссылки"
                  className="p-1.5 text-slate-400 hover:text-indigo-600 rounded hover:bg-white transition-colors"
                  onClick={(e) => handleCopyNoteId(e, note.id)}
                >
                  📋
                </button>
              ) : (
                <button
                  type="button"
                  title="Скопировано"
                  className="p-1.5 text-slate-400 hover:text-indigo-600 rounded hover:bg-white transition-colors"
                  onClick={(e) => handleCopyNoteId(e, note.id)}
                >
                  ✅
                </button>
              )}

              <button
                type="button"
                title="Удалить заметку"
                className="p-1.5 text-slate-400 hover:text-red-600 rounded hover:bg-white transition-colors"
                onClick={(e) => handleRequestRemoveNote(e, note.id)}
              >
                🗑️
              </button>
            </div>
          )}
        </div>
      </SortableNoteRow>
    );
  }

  return (
    <div className="w-full flex-1 bg-white flex flex-col h-full select-none relative">
      <div className="p-4 border-b border-slate-100 flex items-center justify-between gap-2">
        <span className="font-bold text-slate-700 tracking-tight truncate">
          Мои заметки
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium rounded-lg transition-colors cursor-pointer"
            onClick={handleOpenCreateFolder}
          >
            + Папка
          </button>
          <button
            type="button"
            className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium rounded-lg shadow-sm transition-colors cursor-pointer"
            onClick={() => handleCreate(null)}
          >
            + Новая
          </button>
          <button
            type="button"
            onClick={onCloseMobileMenu}
            className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg md:hidden"
            aria-label="Закрыть меню"
          >
            ✕
          </button>
        </div>
      </div>

      <div className="p-3 border-b border-slate-100">
        <div className="grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-xl">
          <button
            type="button"
            className={`py-1.5 text-xs font-medium rounded-lg transition-all cursor-pointer ${
              currentTab === "editor"
                ? "bg-white text-slate-800 shadow-sm"
                : "text-slate-500 hover:text-slate-700"
            }`}
            onClick={handleClickEditor}
          >
            Редактор
          </button>
          <button
            type="button"
            className={`py-1.5 text-xs font-medium rounded-lg transition-all cursor-pointer ${
              currentTab === "graph"
                ? "bg-white text-slate-800 shadow-sm"
                : "text-slate-500 hover:text-slate-700"
            }`}
            onClick={handleClickGraph}
          >
            Граф связей
          </button>
        </div>
      </div>

      <div id="sidebar-link-autocomplete-slot" />

      <div className="px-3 pt-3 space-y-2">
        <div className="relative">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z"
            />
          </svg>
          <input
            type="text"
            value={searchQuery}
            onChange={handleQueryChange}
            placeholder="Поиск по заметкам..."
            className="w-full pl-9 pr-8 py-1.5 text-sm bg-slate-100 border border-transparent rounded-lg focus:bg-white focus:border-indigo-300 focus:outline-none transition-colors placeholder-slate-400"
          />
          {!!searchQuery.length && (
            <button
              type="button"
              title="Очистить поиск"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs font-bold"
              onClick={handleQueryReset}
            >
              ✕
            </button>
          )}
        </div>

        {isCreatingFolder && (
          <form
            onSubmit={handleSubmitCreateFolder}
            className="p-2 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5"
          >
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newFolderName}
                onChange={(e) => {
                  setNewFolderName(e.target.value);
                  if (folderError) setFolderError("");
                }}
                placeholder="Название папки..."
                autoFocus
                className="min-w-0 flex-1 px-2.5 py-1 text-xs bg-white border border-slate-200 rounded-lg focus:border-indigo-300 focus:outline-none"
              />
              <button
                type="submit"
                className="px-2.5 py-1 text-xs font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 shrink-0 cursor-pointer"
              >
                Создать
              </button>
              <button
                type="button"
                onClick={handleCancelCreateFolder}
                className="px-1.5 py-1 text-xs text-slate-400 hover:text-slate-600 shrink-0 cursor-pointer"
                aria-label="Отменить создание папки"
              >
                ✕
              </button>
            </div>
            {folderError && (
              <div className="text-[11px] text-red-600 px-1">{folderError}</div>
            )}
          </form>
        )}
      </div>

      <div
        className={`flex-1 overflow-y-auto p-2 space-y-3 transition-opacity duration-150 ${
          searchQuery !== deferredQuery ? "opacity-60" : "opacity-100"
        }`}
      >
        {isLoadingNotes && (
          <div className="space-y-2.5 pt-2">
            {[1, 2, 3, 4, 5].map((item) => (
              <div
                key={item}
                className="p-3 rounded-xl border border-slate-100 space-y-2"
              >
                <div className="h-4 w-3/4 bg-slate-200 rounded animate-pulse" />
                <div className="h-3 w-1/2 bg-slate-100 rounded animate-pulse" />
              </div>
            ))}
          </div>
        )}

        {!isLoadingNotes && !!searchQuery.length && !filteredNotes.length && (
          <div className="px-2.5 py-4 text-center opacity-50 text-sm">
            Ничего не найдено
          </div>
        )}

        {!isLoadingNotes && (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            {grouped.folders.map((folder) => {
              const folderKey = normalizeCategoryKey(folder.name);
              const isCollapsed =
                !isSearchActive && collapsedFolders.has(folderKey);
              const isEmptyFolder =
                !isSearchActive &&
                (totalCountByFolderKey.get(folderKey) ?? 0) === 0;

              return (
                <div key={folderKey} className="space-y-1">
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => handleToggleFolder(folder.name)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        handleToggleFolder(folder.name);
                      }
                    }}
                    className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-100 text-xs font-semibold text-slate-600 cursor-pointer"
                  >
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      <span className="shrink-0">
                        {isCollapsed ? "▸" : "▾"}
                      </span>
                      <span className="truncate">{folder.name}</span>
                      <span className="text-[11px] font-normal text-slate-400 shrink-0">
                        {folder.notes.length}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        title={`Новая заметка в «${folder.name}»`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCreate(folder.name);
                        }}
                        className="px-1.5 py-0.5 text-slate-500 hover:text-indigo-600 hover:bg-white rounded cursor-pointer"
                      >
                        +
                      </button>
                      {isEmptyFolder && (
                        <button
                          type="button"
                          title={`Удалить пустую папку «${folder.name}»`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveEmptyFolder(folder.name);
                          }}
                          className="px-1.5 py-0.5 text-slate-400 hover:text-red-600 hover:bg-white rounded cursor-pointer"
                        >
                          🗑️
                        </button>
                      )}
                    </div>
                  </div>

                  {!isCollapsed && (
                    <SortableContext
                      items={folder.notes.map((note) => note.id)}
                      strategy={verticalListSortingStrategy}
                    >
                      <div className="space-y-1 pl-1">
                        {folder.notes.length ? (
                          folder.notes.map((note) => renderNoteCard(note))
                        ) : (
                          <div className="px-3 py-1.5 text-xs text-slate-400">
                            Пока пусто
                          </div>
                        )}
                      </div>
                    </SortableContext>
                  )}
                </div>
              );
            })}

            {grouped.rootNotes.length > 0 && (
              <SortableContext
                items={grouped.rootNotes.map((note) => note.id)}
                strategy={verticalListSortingStrategy}
              >
                <div className="space-y-1">
                  {grouped.rootNotes.map((note) => renderNoteCard(note))}
                </div>
              </SortableContext>
            )}
          </DndContext>
        )}
      </div>

      <div className="p-3 border-t border-slate-100 mt-auto">
        <button
          type="button"
          className="w-full py-2 px-3 text-xs font-medium text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
          onClick={handleLogout}
        >
          <span>Выйти из аккаунта</span>
        </button>
      </div>
    </div>
  );
});
