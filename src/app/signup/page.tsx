import SignupForm from './SignupForm'

export default function SignupPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4 py-8">
      <div className="w-full max-w-md rounded-2xl bg-white p-8 shadow-lg">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-green-100 text-3xl">
            🐑
          </div>
          <h1 className="text-2xl font-bold text-gray-900">BAA BAA Shed</h1>
          <p className="mt-1 text-sm text-gray-500">
            Apna naya farm banayein aur shuru karein
          </p>
        </div>
        <SignupForm />
      </div>
    </div>
  )
}