"use client";

import { useEffect, useRef, useState } from "react";

const COMMIT_MS = 250;

type Props = {
  value: string;
  onCommit: (value: string) => void;
  label: string;
  placeholder?: string;
  /** The problem with this nickname, shown by the caller under the field with this id. */
  errorId?: string;
  invalid?: boolean;
};

/** Typing stays local; the shared settings (and their localStorage write and card re-fit) update after a pause or on blur. */
export function NicknameInput({ value, onCommit, label, placeholder, errorId, invalid }: Props) {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    setText(value);
  }

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<string | null>(null);
  const commit = useRef(onCommit);
  useEffect(() => {
    commit.current = onCommit;
  });

  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (pending.current !== null) {
      const v = pending.current;
      pending.current = null;
      commit.current(v);
    }
  };
  useEffect(() => flush, []);

  return (
    <input
      type="text"
      className="share-nick"
      aria-label={label}
      placeholder={placeholder}
      aria-invalid={invalid ? true : undefined}
      aria-describedby={invalid ? errorId : undefined}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        pending.current = e.target.value;
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(flush, COMMIT_MS);
      }}
      onBlur={flush}
    />
  );
}
