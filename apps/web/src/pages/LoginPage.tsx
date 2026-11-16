import { zodResolver } from '@hookform/resolvers/zod';
import { Eye, EyeOff, Gem, Loader2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useLocation, useNavigate } from 'react-router';
import { z } from 'zod';
import { FormField } from '@/components/common/FormField';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { toApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { safeReturnTo } from '@/shared/auth/route-guards';
import { useMessages, type Messages } from '@/shared/i18n';

function createLoginSchema(m: Messages) {
  return z.object({
    email: z.string().trim().min(1, m.auth.invalidEmail).pipe(z.email(m.auth.invalidEmail)),
    password: z.string().min(1, m.auth.passwordRequired).max(256),
  });
}

type LoginForm = z.infer<ReturnType<typeof createLoginSchema>>;

export function LoginPage() {
  const m = useMessages();
  const { login, sessionExpired } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [showPassword, setShowPassword] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const schema = useMemo(() => createLoginSchema(m), [m]);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginForm>({
    resolver: zodResolver(schema),
    defaultValues: { email: '', password: '' },
  });

  async function onSubmit(values: LoginForm) {
    setFormError(null);
    try {
      await login(values);
      navigate(safeReturnTo(new URLSearchParams(location.search).get('returnTo')), {
        replace: true,
      });
    } catch (error) {
      const apiError = toApiError(error);
      if (apiError.code === 'INVALID_CREDENTIALS') setFormError(m.auth.invalidCredentials);
      else if (apiError.code === 'TOO_MANY_REQUESTS') setFormError(m.auth.tooManyRequests);
      else setFormError(m.auth.genericError);
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-[radial-gradient(ellipse_at_top,var(--color-emerald-100),transparent_60%)] px-4 py-10">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <span className="flex size-12 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
            <Gem className="size-6" aria-hidden />
          </span>
          <div>
            <p className="text-lg font-semibold tracking-wide">{m.app.name}</p>
            <p className="text-sm text-muted-foreground">{m.app.tagline}</p>
          </div>
        </div>

        <Card className="shadow-sm">
          <CardHeader>
            <CardTitle className="text-xl">
              <h1>{m.auth.title}</h1>
            </CardTitle>
            <CardDescription>{m.auth.subtitle}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
              {sessionExpired && !formError ? (
                <p
                  role="status"
                  className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800"
                >
                  {m.auth.sessionExpired}
                </p>
              ) : null}
              {formError ? (
                <p
                  role="alert"
                  className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700"
                  data-testid="login-error"
                >
                  {formError}
                </p>
              ) : null}

              <FormField label={m.auth.email} error={errors.email} required>
                <Input
                  type="email"
                  autoComplete="username"
                  inputMode="email"
                  placeholder={m.auth.emailPlaceholder}
                  className="h-10"
                  {...register('email')}
                />
              </FormField>

              <FormField
                label={m.auth.password}
                error={errors.password}
                required
                trailing={
                  <button
                    type="button"
                    onClick={() => setShowPassword((value) => !value)}
                    className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                    aria-label={showPassword ? m.auth.hidePassword : m.auth.showPassword}
                  >
                    {showPassword ? (
                      <EyeOff className="size-4" aria-hidden />
                    ) : (
                      <Eye className="size-4" aria-hidden />
                    )}
                  </button>
                }
              >
                <Input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  className="h-10 pr-10"
                  {...register('password')}
                />
              </FormField>

              <Button type="submit" className="h-10 w-full" disabled={isSubmitting}>
                {isSubmitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
                {isSubmitting ? m.auth.submitting : m.auth.submit}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
