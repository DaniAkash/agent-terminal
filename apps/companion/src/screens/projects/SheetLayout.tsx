import type { ReactNode } from 'react'
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  Text,
  View,
} from 'react-native'
import { Button } from '@/components/ui/Button'
import { useElevation } from '@/modules/theme/elevation.hooks'

interface SheetLayoutProps {
  visible: boolean
  title: string
  onDismiss: () => void
  onSubmit: () => void
  submitLabel: string
  isSubmitting?: boolean
  children: ReactNode
}

// Shared Modal + backdrop + raised card for the New project, New tab and
// Rename sheets, laid out like the desktop's dialog frame: title, fields,
// then a footer under a hairline with Cancel before the action.
export function SheetLayout({
  visible,
  title,
  onDismiss,
  onSubmit,
  submitLabel,
  isSubmitting,
  children,
}: SheetLayoutProps) {
  const elevation = useElevation('dialog')
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onDismiss}
    >
      {/* The card has to ride above the keyboard. Every sheet here opens
          straight into a text field, and without this the submit and cancel
          buttons sit underneath it: the form could be filled in but never
          sent, which is the whole of "create a workspace" from the phone. */}
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        className="flex-1 justify-end"
      >
        <Pressable className="flex-1 bg-black/40" onPress={onDismiss} />
        <View
          className="bg-surface-raised rounded-t-lg px-4 pt-5 pb-4"
          style={elevation}
        >
          <Text className="text-fg-1 text-title mb-4 font-semibold">
            {title}
          </Text>
          {children}
          <View className="border-border mt-5 flex-row justify-end gap-2 border-t pt-3">
            <Button
              label="Cancel"
              variant="ghost"
              onPress={onDismiss}
              disabled={isSubmitting === true}
            />
            <Button
              label={submitLabel}
              onPress={onSubmit}
              disabled={isSubmitting === true}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}
