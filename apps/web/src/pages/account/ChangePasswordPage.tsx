import { zodResolver } from '@hookform/resolvers/zod';
import { Gem, Loader2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { FormField } from '@/components/common/FormField';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { authApi } from '@/shared/api/endpoints';
import { toApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { createChangePasswordSchema } from './password-schema';

type PasswordForm = z.infer<ReturnType<typeof createChangePasswordSchema>>;

/**
 * Смена пароля. При временном пароле (passwordChangeRequired) — единственная доступная страница:
 * остальные маршруты перенаправляют сюда (RequireAuth), меню и навигация не показываются.
 */
export function ChangePasswordPage() {
  const m = useMessages();
  const t = m.account;
  const { user, refreshProfile, logout } = useAuth();
  const navigate = useNavigate();
  const required = user?.passwordChangeRequired ?? false;
  const [formError, setFormError] = useState<string | null>(null);
  const [currentError, setCurrentError] = useState<string | null>(null);
  const schema = useMemo(() => createChangePasswordSchema(m), [m]);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<PasswordForm>({
    resolver: zodResolver(schema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });

  async function onSubmit(values: PasswordForm) {
    setFormError(null);
    setCurrentError(null);
    try {
      await authApi.changePassword({
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
      });
    } catch (e) {
      const err = toApiError(e);
      const current = err.details?.find((d) => d.field === 'currentPassword');
      if (current) setCurrentError(current.messages[0] ?? t.wrongCurrent);
      else setFormError(err.message);
      return;
    }
    try {
      await refreshProfile();
    } catch {
      /* профиль обновится при следующем запросе */
    }
    toast.success(t.done);
    navigate('/', { replace: true });
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-[radial-gradient(ellipse_at_top,var(--color-emerald-100),transparent_60%)] px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <span className="flex size-12 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
            <Gem className="size-6" aria-hidden />
          </span>
          <p className="text-lg font-semibold tracking-wide">{m.app.name}</p>
        </div>
        <Card className="shadow-sm">
          <CardHeader>
            <CardTitle className="text-xl">
              <h1>{t.passwordTitle}</h1>
            </CardTitle>
            <CardDescription>{required ? t.passwordRequiredNote : t.passwordNote}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
              {formError ? (
                <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                  {formError}
                </p>
              ) : null}
              <FormField
                label={t.currentPassword}
                error={currentError ?? errors.currentPassword}
                required
              >
                <Input
                  type="password"
                  autoComplete="current-password"
                  className="h-10"
                  {...register('currentPassword')}
                />
              </FormField>
              <FormField
                label={t.newPassword}
                error={errors.newPassword}
                description={t.newMin}
                required
              >
                <Input
                  type="password"
                  autoComplete="new-password"
                  className="h-10"
                  {...register('newPassword')}
                />
              </FormField>
              <FormField label={t.confirmPassword} error={errors.confirmPassword} required>
                <Input
                  type="password"
                  autoComplete="new-password"
                  className="h-10"
                  {...register('confirmPassword')}
                />
              </FormField>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" className="h-10 flex-1" disabled={isSubmitting}>
                  {isSubmitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
                  {isSubmitting ? t.submitting : t.submit}
                </Button>
                {required ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-10"
                    onClick={() => {
                      void logout().then(() => navigate('/login', { replace: true }));
                    }}
                  >
                    {m.auth.logout}
                  </Button>
                ) : (
                  <Button asChild variant="outline" className="h-10">
                    <Link to="/">{t.back}</Link>
                  </Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
