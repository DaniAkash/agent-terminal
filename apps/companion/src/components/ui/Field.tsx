import { Text, TextInput, type TextInputProps, View } from 'react-native'

interface FieldProps
  extends Pick<
    TextInputProps,
    | 'value'
    | 'onChangeText'
    | 'onBlur'
    | 'placeholder'
    | 'autoFocus'
    | 'autoCapitalize'
    | 'autoCorrect'
    | 'keyboardType'
    | 'secureTextEntry'
    | 'onSubmitEditing'
    | 'returnKeyType'
  > {
  label: string
  error?: string | undefined
  /** Mono for values that are code: paths, fingerprints, tokens. */
  mono?: boolean
}

/** A labelled text input: the desktop's input at touch size. */
export function Field({ label, error, mono = false, ...input }: FieldProps) {
  return (
    <View className="gap-1">
      <Text className="text-fg-2 text-label">{label}</Text>
      <TextInput
        {...input}
        accessibilityLabel={label}
        placeholderTextColorClassName="accent-fg-3"
        selectionColorClassName="accent-primary"
        cursorColorClassName="accent-primary"
        className={`border-input bg-surface-0 text-fg-1 h-11 rounded-sm border px-3 ${
          mono ? 'text-mono-label font-mono' : 'text-body'
        }`}
      />
      {error !== undefined && (
        <Text className="text-status-error-text text-caption">{error}</Text>
      )}
    </View>
  )
}
