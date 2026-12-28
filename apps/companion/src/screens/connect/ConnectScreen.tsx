import { Redirect } from 'expo-router'
import type { ReactNode } from 'react'
import { type Control, Controller, type FieldErrors } from 'react-hook-form'
import { Pressable, Text, TextInput, View } from 'react-native'
import { useConnectData } from './connect.data'
import { connectErrorMessage } from './connect.helpers'
import type { ConnectInputs } from './connect.schemas'

export function ConnectScreen() {
  const { form, onSubmit, status, serverError } = useConnectData()

  if (status === 'connected') return <Redirect href="/" />

  const {
    control,
    formState: { errors, isSubmitting },
  } = form
  const disabled = isSubmitting || status === 'connecting'
  const serverMessage = connectErrorMessage(status, serverError)

  return (
    <View className="bg-background flex-1 p-6">
      <View className="gap-6">
        <ConnectHeader />
        <UrlField control={control} errors={errors} />
        <TokenField control={control} errors={errors} />
        <FingerprintField control={control} errors={errors} />
        <FormErrors rootMessage={errors.root?.message} server={serverMessage} />
        <SubmitButton onPress={onSubmit} disabled={disabled} />
      </View>
    </View>
  )
}

function ConnectHeader() {
  return (
    <View className="gap-2">
      <Text className="text-foreground text-display font-semibold">
        Pair with desktop
      </Text>
      <Text className="text-muted-foreground text-body">
        Copy connect_url, token and fingerprint from the desktop's dev config
        file. The desktop rewrites connect_url each launch with the port it
        actually bound.
      </Text>
    </View>
  )
}

function LabeledField({
  label,
  error,
  children,
}: {
  label: string
  error: string | undefined
  children: ReactNode
}) {
  return (
    <View className="gap-2">
      <Text className="text-muted-foreground text-label">{label}</Text>
      {children}
      {error && <Text className="text-destructive text-caption">{error}</Text>}
    </View>
  )
}

type FieldProps = {
  control: Control<ConnectInputs>
  errors: FieldErrors<ConnectInputs>
}

function UrlField({ control, errors }: FieldProps) {
  return (
    <LabeledField label="WSS URL" error={errors.url?.message}>
      <Controller
        control={control}
        name="url"
        render={({ field: { onChange, value, onBlur } }) => (
          <TextInput
            className="border-input bg-card text-foreground text-body rounded-md border px-3 py-3"
            placeholder="ws://192.168.1.42:47823/stream"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            value={value}
            onBlur={onBlur}
            onChangeText={onChange}
          />
        )}
      />
    </LabeledField>
  )
}

function TokenField({ control, errors }: FieldProps) {
  return (
    <LabeledField label="Token" error={errors.token?.message}>
      <Controller
        control={control}
        name="token"
        render={({ field: { onChange, value, onBlur } }) => (
          <TextInput
            className="border-input bg-card text-foreground text-mono-label rounded-md border px-3 py-3 font-mono"
            placeholder="paste the UUID from companion-dev.json"
            autoCapitalize="none"
            autoCorrect={false}
            value={value}
            onBlur={onBlur}
            onChangeText={onChange}
          />
        )}
      />
    </LabeledField>
  )
}

function FingerprintField({ control, errors }: FieldProps) {
  return (
    <LabeledField label="TLS fingerprint" error={errors.fingerprint?.message}>
      <Controller
        control={control}
        name="fingerprint"
        render={({ field: { onChange, value, onBlur } }) => (
          <TextInput
            className="border-input bg-card text-foreground text-mono-label rounded-md border px-3 py-3 font-mono"
            placeholder="paste the fingerprint from companion-dev.json"
            autoCapitalize="none"
            autoCorrect={false}
            multiline
            value={value}
            onBlur={onBlur}
            onChangeText={onChange}
          />
        )}
      />
    </LabeledField>
  )
}

function FormErrors({
  rootMessage,
  server,
}: {
  rootMessage: string | undefined
  server: string | null
}) {
  return (
    <>
      {rootMessage && (
        <Text className="text-destructive text-body">{rootMessage}</Text>
      )}
      {server && <Text className="text-destructive text-body">{server}</Text>}
    </>
  )
}

function SubmitButton({
  onPress,
  disabled,
}: {
  onPress: () => void
  disabled: boolean
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      className="bg-accent items-center rounded-md px-4 py-3"
    >
      <Text className="text-accent-foreground text-body font-medium">
        {disabled ? 'Connecting…' : 'Connect'}
      </Text>
    </Pressable>
  )
}
