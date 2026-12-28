import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { Pressable, Text, View } from 'react-native'
import { z } from 'zod'
import { DisclosureChevron } from '@/components/ui/DisclosureChevron'
import { Field } from '@/components/ui/Field'
import { sendCreateTab } from '@/modules/wss/client'
import { SheetLayout } from './SheetLayout'

const schema = z.object({
  label: z.string().max(80).optional(),
  cwd: z.string().optional(),
  cmd: z.string().optional(),
})

type FormValues = z.infer<typeof schema>

interface Props {
  projectId: string | null
  onDismiss: () => void
}

// fallow-ignore-next-line complexity
export function NewTabSheet({ projectId, onDismiss }: Props) {
  const [advanced, setAdvanced] = useState(false)
  const {
    control,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
    setError,
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { label: '', cwd: '', cmd: '' },
  })

  // fallow-ignore-next-line complexity
  const onSubmit = async (values: FormValues) => {
    if (!projectId) return
    try {
      const body: import('@/modules/wss/protocol.gen').CreateTabBody = {
        project_id: projectId,
      }
      if (values.label) body.label = values.label
      if (values.cwd) body.cwd = values.cwd
      if (values.cmd) body.cmd = values.cmd
      await sendCreateTab(body)
    } catch (err) {
      setError('label', {
        message: err instanceof Error ? err.message : String(err),
      })
      return
    }
    reset()
    setAdvanced(false)
    onDismiss()
  }

  return (
    <SheetLayout
      visible={projectId !== null}
      title="New tab"
      onDismiss={onDismiss}
      onSubmit={handleSubmit(onSubmit)}
      submitLabel="Create"
      isSubmitting={isSubmitting}
    >
      <View className="gap-3">
        <Controller
          control={control}
          name="label"
          render={({ field: { value, onChange, onBlur } }) => (
            <Field
              label="Label (optional)"
              autoFocus
              value={value ?? ''}
              onChangeText={onChange}
              onBlur={onBlur}
              placeholder="shell"
              error={errors.label?.message}
            />
          )}
        />
        <Pressable
          onPress={() => setAdvanced((v) => !v)}
          accessibilityRole="button"
          accessibilityState={{ expanded: advanced }}
          className="active:bg-pressed -mx-1 min-h-11 flex-row items-center gap-2 self-start rounded-sm px-1"
        >
          <DisclosureChevron open={advanced} />
          <Text className="text-fg-2 text-body">Advanced</Text>
        </Pressable>
        {advanced && (
          <>
            <Controller
              control={control}
              name="cwd"
              render={({ field: { value, onChange, onBlur } }) => (
                <Field
                  label="Starting cwd"
                  mono
                  value={value ?? ''}
                  onChangeText={onChange}
                  onBlur={onBlur}
                  placeholder="/Users/you/repo"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              )}
            />
            <Controller
              control={control}
              name="cmd"
              render={({ field: { value, onChange, onBlur } }) => (
                <Field
                  label="Command (defaults to $SHELL)"
                  mono
                  value={value ?? ''}
                  onChangeText={onChange}
                  onBlur={onBlur}
                  placeholder="/bin/zsh"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              )}
            />
          </>
        )}
      </View>
    </SheetLayout>
  )
}
