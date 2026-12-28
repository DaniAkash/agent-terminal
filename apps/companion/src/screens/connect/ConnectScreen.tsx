import { Redirect } from 'expo-router'
import { type Control, Controller, type FieldErrors } from 'react-hook-form'
import { Text, View } from 'react-native'
import { Button } from '@/components/ui/Button'
import { Field } from '@/components/ui/Field'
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
    <View className="bg-surface-0 flex-1 p-6">
      <View className="gap-4">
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
      <Text className="text-fg-1 text-title font-semibold">
        Pair with desktop
      </Text>
      <Text className="text-fg-2 text-body">
        Copy connect_url, token and fingerprint from the desktop's dev config
        file. The desktop rewrites connect_url each launch with the port it
        actually bound.
      </Text>
    </View>
  )
}

type FieldProps = {
  control: Control<ConnectInputs>
  errors: FieldErrors<ConnectInputs>
}

function UrlField({ control, errors }: FieldProps) {
  return (
    <Controller
      control={control}
      name="url"
      render={({ field: { onChange, value, onBlur } }) => (
        <Field
          label="WSS URL"
          mono
          error={errors.url?.message}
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
  )
}

function TokenField({ control, errors }: FieldProps) {
  return (
    <Controller
      control={control}
      name="token"
      render={({ field: { onChange, value, onBlur } }) => (
        <Field
          label="Token"
          mono
          error={errors.token?.message}
          placeholder="paste the UUID from companion-dev.json"
          autoCapitalize="none"
          autoCorrect={false}
          value={value}
          onBlur={onBlur}
          onChangeText={onChange}
        />
      )}
    />
  )
}

function FingerprintField({ control, errors }: FieldProps) {
  return (
    <Controller
      control={control}
      name="fingerprint"
      render={({ field: { onChange, value, onBlur } }) => (
        <Field
          label="TLS fingerprint"
          mono
          error={errors.fingerprint?.message}
          placeholder="paste the fingerprint from companion-dev.json"
          autoCapitalize="none"
          autoCorrect={false}
          value={value}
          onBlur={onBlur}
          onChangeText={onChange}
        />
      )}
    />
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
        <Text className="text-status-error-text text-body">{rootMessage}</Text>
      )}
      {server && (
        <Text className="text-status-error-text text-body">{server}</Text>
      )}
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
    <Button
      label={disabled ? 'Connecting…' : 'Connect'}
      onPress={onPress}
      disabled={disabled}
    />
  )
}
