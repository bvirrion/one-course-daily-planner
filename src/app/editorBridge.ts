/**
 * Text commands of the active text editor, registered by TextMode.vue so the
 * right-click menu can run them without knowing about CodeMirror.
 */
export interface EditorCommands {
  hasSelection(): boolean;
  cut(): void;
  copy(): void;
  paste(): void;
  deleteSelection(): void;
  selectAll(): void;
  focus(): void;
  /** Editors with their own history (Schedules) handle undo themselves. */
  undo?(): void;
  redo?(): void;
  canUndo?(): boolean;
  /** Ctrl+N in text mode: add a "- " line at the end of that day's section (creating the day if needed) and put the caret there. */
  insertTask?(date: string): void;
}

export const editorBridge: { current: EditorCommands | null } = { current: null };
