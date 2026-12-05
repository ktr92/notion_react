import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from "react";
import { parseMarkdown } from "../utils/mdParser";
import { useNotes, type Note } from "../store/useNotes";
import { createPortal } from "react-dom";
import { getLinkTriggerState } from "../utils/mdLinks";
import { LinkAutocompletePortal } from "./LinkAutocompletePortal";
import { getNoteStats } from "./../utils/noteStats";
import { useUnsavedChangesWarning } from "../hooks/useUnsavedChangesWarning";

/**
 * Компонент редактора и предпросмотра заметок.
 * Важная архитектурная особенность: в App.tsx этот компонент рендерится с пропсом key={activeNoteId}.
 * Благодаря этому при переключении на другую заметку React полностью пересоздает компонент с нуля,
 * и локальные стейты title/content автоматически инициализируются данными новой заметки без лишних useEffect.
 */
export function NoteEditor() {
  // Достаем ID активной заметки и находим её актуальную версию в глобальном сторе Zustand
  const noteId = useNotes((state) => state.activeNoteId);
  const note = useNotes((state) =>
    state.notes.find((note) => note.id === noteId),
  );


  // Экшены стора для сохранения изменений и навигации по вики-ссылкам
  const saveTitle = useNotes((state) => state.updateNoteTitle);
  const saveContent = useNotes((state) => state.updateNoteContent);
  const changeNote = useNotes((state) => state.setActiveNoteId);
  const notes = useNotes((state) => state.notes);

  const [prevCloudTitle, setPrevCloudTitle] = useState(note?.title);
  const [prevCloudText, setPrevCloudText] = useState(note?.content);
  const [prevQuery, setPrevQuery] = useState("");

  // Режим отображения: "Edit" (редактирование) или "Preview" (рендер HTML из Markdown)
  const [mode, setMode] = useState<"Edit" | "Preview">("Edit");

  // Изолированные локальные стейты для ввода текста:
  // нужны для того, чтобы при каждом нажатии клавиши не обновлять глобальный стор
  // и не запускать тяжелый пересчет связей графа и запросы в Supabase.
  const [title, setTitle] = useState(note ? note.title : "");
  const [content, setContent] = useState(note ? note.content : "");

  // Вычисляемое состояние (Derived State): true, пока локальный текст отличается от сохраненного в сторе
  const [isTyping, setIsTyping] = useState(false);
  useUnsavedChangesWarning(isTyping);

  if (
    note &&
    (note.title !== prevCloudTitle || note?.content !== prevCloudText)
  ) {
    setPrevCloudTitle(note.title);
    setPrevCloudText(note.content);

    if (!isTyping) {
      setTitle(note.title);
      setContent(note.content);
    }
  }

  const handleEdit = () => {
    setMode("Edit");
  };
  const handleChangeTitle = (e: React.ChangeEvent<HTMLInputElement>) => {
    setTitle(e.target.value);
    setIsTyping(true);
  };
  const handleChangeText = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setContent(e.target.value);
    setCursorPos(e.currentTarget.selectionStart);
    setIsTyping(true);
  };
  const handlePreview = () => {
    setMode("Preview");
  };

  // Делегирование кликов (Event Delegation) в режиме Preview:
  // парсер превращает [[ID]] в кнопки <button data-note-id="...">.
  // Вместо навешивания обработчиков на каждую кнопку, мы ловим всплывающий клик на общем контейнере,
  // ищем ближайший элемент с атрибутом data-note-id и переключаем активную заметку (SPA-переход).
  const handlePreviewClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const isbutton = target.closest("[data-note-id]") as HTMLElement;

    if (isbutton) {
      const linkId = isbutton.dataset.noteId;
      if (linkId) {
        // Проверяем, что заметка с таким ID реально существует, чтобы не открыть пустой экран
        if (notes.some((note) => note.id === linkId)) {
          changeNote(linkId);
        }
      }
    }
  };

  // Механика автосохранения с дебаунсом (Debounce 500 мс):
  // при каждом изменении title или content запускается таймер на 500 мс.
  // Если пользователь продолжает печатать, cleanup-функция отменяет предыдущий таймер.
  // Отправка в Zustand (и далее в Supabase) происходит только через 0.5 сек после паузы в наборе текста.
  useEffect(() => {
    if (!noteId || !isTyping) return;

    let timeout: ReturnType<typeof setTimeout>;
    if (title !== note?.title || content !== note?.content) {
      timeout = setTimeout(() => {
        if (title !== note?.title) {
          saveTitle(noteId!, title);
        }
        if (content !== note?.content) {
          saveContent(noteId!, content);
        }
        setIsTyping(false);
      }, 500);
    }

    return () => {
      clearTimeout(timeout);
    };
  }, [title, content]);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [cursorPos, setCursorPos] = useState<number | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);

  function handleChangeCursor(
    e: React.SyntheticEvent<HTMLTextAreaElement>,
  ): void {
    setCursorPos(e.currentTarget.selectionStart);
  }

  const trigger = getLinkTriggerState(content, cursorPos);
  let links: Note[] = [];
  if (trigger.isOpen) {
    links = notes.filter(
      (n) =>
        n.id !== noteId &&
        n.title.toLowerCase().includes(trigger.query.toLowerCase()),
    );
  }

  if (prevQuery !== trigger.query) {
    setPrevQuery(trigger.query);
    setSelectedIndex(0);
  }

  const categories = useMemo(() => new Set(notes.map((n) => n.category)), [notes])

  const notesTitlesMap = useMemo(
    () => Object.fromEntries(notes.map((n) => [n.id, n.title])),
    [notes],
  );

  function insertLink(targetNoteId: string, targetNoteTitle: string) {
    if (trigger.isOpen && cursorPos !== null) {
      const safeTitle = targetNoteTitle.trim() || "Без названия";

      const newText =
        content.slice(0, trigger.startIndex) +
        `[[${safeTitle}|${targetNoteId}]]` +
        content.slice(cursorPos);
      const nextCursor =
        trigger.startIndex + safeTitle.length + targetNoteId.length + 5;
      setContent(newText);
      setIsTyping(true);
      setCursorPos(null);
      window.requestAnimationFrame(() => {
        textareaRef.current?.focus();
        textareaRef.current?.setSelectionRange(nextCursor, nextCursor);
      });
    }
  }
  const noteStats = useMemo(() => getNoteStats(content), [content]);

  function handleControlLinks(e: KeyboardEvent<HTMLTextAreaElement>): void {
    if (!trigger.isOpen) return;

    const key = e.key;
    if (key === "ArrowDown") {
      e.preventDefault();
      if (links.length > 0) {
        setSelectedIndex(
          selectedIndex + 1 < links.length ? selectedIndex + 1 : 0,
        );
      }
    }
    if (key === "ArrowUp") {
      e.preventDefault();
      if (links.length > 0) {
        setSelectedIndex(
          selectedIndex - 1 >= 0 ? selectedIndex - 1 : links.length - 1,
        );
      }
    }
    if (key === "Enter" || key === "Tab") {
      e.preventDefault();
      if (links.length > 0) {
        insertLink(links[selectedIndex].id, links[selectedIndex].title);
      }
    }
    if (key === "Escape") {
      e.preventDefault();
      setCursorPos(null);
    }
  }

  // Заглушка на случай, если заметка не выбрана или была удалена
  if (!noteId) {
    return (
      <div className="p-4">Такой заметки нет... Создайте новую заметку.</div>
    );
  }

  function handleCategoryChange(event: ChangeEvent<HTMLSelectElement, HTMLSelectElement>): void {
    throw new Error("Function not implemented.");
  }

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 sm:px-6 py-3 shadow-sm">
        {/* Верхняя панель редактора: поле заголовка и переключатель режимов Edit / Preview */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-3 shadow-sm">
          <div className="flex flex-col gap-1.5 flex-1 min-w-0">
            <input
              type="text"
              placeholder="Без названия"
              className="text-xl font-bold bg-transparent border-none outline-none focus:ring-0 w-full placeholder-slate-400"
              value={title}
              onChange={handleChangeTitle}
            />

            {/* Селектор категории (папки) */}
            <div className="flex items-center gap-1.5 text-xs text-slate-500">
              <span>📁</span>
              <select
                value={note?.category ?? ""}
                onChange={handleCategoryChange}
                aria-label="Папка заметки"
                className="bg-slate-100 hover:bg-slate-200/70 text-slate-700 font-medium rounded-md px-2 py-1 border border-transparent focus:border-indigo-300 focus:bg-white focus:outline-none transition-colors cursor-pointer max-w-[200px] truncate"
              >
                <option value="">Без папки</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
                <option value="__NEW__">+ Новая папка...</option>
              </select>
            </div>
          </div>

          <div className="flex items-center bg-slate-100 p-1 rounded-xl shadow-inner border border-slate-200">
            <button
              onClick={handleEdit}
              className={`flex items-center space-x-2 px-4 py-1.5 rounded-lg text-sm font-medium  transition-all duration-200 ${mode === "Edit" ? "bg-white text-slate-800 shadow-sm" : " text-slate-500 hover:text-slate-800"}`}
            >
              <svg
                xmlns="http://w3.org"
                className="h-4 w-4 text-indigo-500"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"
                />
              </svg>
              <span>Edit</span>
            </button>

            <button
              onClick={handlePreview}
              className={`flex items-center space-x-2 px-4 py-1.5 rounded-lg text-sm font-medium  transition-all duration-200 ${mode === "Preview" ? "bg-white text-slate-800 shadow-sm" : " text-slate-500 hover:text-slate-800"}`}
            >
              <svg
                xmlns="http://w3.org"
                className="h-4 w-4"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                />
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
                />
              </svg>
              <span>Preview</span>
            </button>
          </div>
        </div>

        {/* Основная рабочая область редактора */}
        <div className="flex-1 flex flex-col min-h-0 bg-white m-4 rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          {mode === "Edit" && (
            <div className="flex-1 flex flex-col p-6 min-h-0">
              <div className="relative flex-1 flex flex-col min-h-0">
                <textarea
                  value={content}
                  onChange={(e) => handleChangeText(e)}
                  onClick={(e) => handleChangeCursor(e)}
                  onKeyDown={(e) => handleControlLinks(e)}
                  ref={textareaRef}
                  placeholder="Начните писать здесь в формате Markdown..."
                  className="flex-1 w-full resize-none border-none outline-none focus:ring-0 p-0 text-slate-700 font-mono text-base leading-relaxed placeholder-slate-400 focus:outline-none"
                ></textarea>
              </div>

              <div className=" flex justify-between items-center pt-3 border-t border-slate-100">
                <div className="text-slate-400 text-xs">
                  {noteStats.wordsCount} слов · {noteStats.charsCount} симв. · ~
                  {noteStats.readingTimeMinutes} мин · 🔗 {noteStats.linksCount}
                </div>
                {/* Визуальный индикатор статуса синхронизации на базе вычисляемого isTyping */}
                {isTyping && (
                  <div className="flex justify-end items-center space-x-2 text-xs text-slate-400 font-mono">
                    <span className="inline-block w-2 h-2 bg-amber-400 rounded-full animate-pulse"></span>
                    <span>Печатает (ожидание сохранения...)</span>
                  </div>
                )}
                {!isTyping && (
                  <div className="flex justify-end items-center space-x-2 text-xs text-slate-400 font-mono">
                    <span className="inline-block w-2 h-2 bg-green-400 rounded-full"></span>
                    <span>Сохранено</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Режим предпросмотра: безопасный рендер HTML (защита от XSS вшита внутрь parseMarkdown).
              Стилизация дочерних тегов (h1-h3, strong, button) задана через произвольные селекторы Tailwind [&>tag]. */}
          {mode === "Preview" && (
            <div
              className="flex-1 overflow-y-auto p-8 text-slate-600 leading-relaxed space-y-4
                [&>h1]:text-3xl [&>h1]:font-bold [&>h1]:text-slate-600 [&>h1]:mt-0 [&>h1]:mb-4 [&>h1]:border-b [&>h1]:pb-2
                [&>h2]:text-2xl [&>h2]:font-bold [&>h2]:text-slate-600 [&>h2]:mt-0 [&>h2]:mb-3
                [&>h3]:text-xl [&>h3]:font-semibold [&>h3]:text-slate-600 [&>h3]:mt-0 [&>h3]:mb-2
                [&>p]:mb-3
                [&>strong]:font-semibold [&>strong]:text-slate-600
                [&>br]:mb-2
                [&_button]:text-blue-500"
              dangerouslySetInnerHTML={{
                __html: parseMarkdown(content, notesTitlesMap),
              }}
              onClick={handlePreviewClick}
            ></div>
          )}
        </div>
      </div>

      {trigger.isOpen &&
        document.getElementById("sidebar-link-autocomplete-slot") &&
        createPortal(
          <LinkAutocompletePortal
            isOpen={trigger.isOpen}
            links={links}
            selectedIndex={selectedIndex}
            onSelect={insertLink}
            onClose={() => setCursorPos(null)}
          />,
          document.getElementById("sidebar-link-autocomplete-slot")!,
        )}
    </>
  );
}
