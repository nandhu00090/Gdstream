import React, {useEffect, useRef, useState} from 'react';
import {TextInput, type TextInputProps} from 'react-native';

export const CatalogSearchInput = React.memo(function CatalogSearchInput({initial, apply, inputRef, ...props}: TextInputProps & {
  initial: string; apply: (text: string) => void; inputRef: React.RefObject<React.ComponentRef<typeof TextInput> | null>;
}) {
  const [text, setText] = useState(initial);
  const pending = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(pending.current), []);
  return <TextInput {...props} ref={inputRef} value={text} onChangeText={next => {
    setText(next);
    clearTimeout(pending.current);
    if (next) pending.current = setTimeout(() => apply(next), 175);
    else apply('');
  }} onSubmitEditing={event => {
    clearTimeout(pending.current);
    apply(text);
    props.onSubmitEditing?.(event);
  }} />;
});
