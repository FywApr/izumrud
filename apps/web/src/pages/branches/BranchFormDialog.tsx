import {
  BRANCH_TYPE_LABELS,
  BRANCH_TYPES,
  type BranchDetail,
  type BranchType,
  type WeeklySchedule,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { WeeklyScheduleEditor } from '@/components/branches/WeeklyScheduleEditor';
import { RestrictionBanner } from '@/components/franchise/reports/RestrictionPanel';
import { useRestriction } from '@/components/franchise/reports/use-restriction';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { branchesApi } from '@/shared/api/branches-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';

const NONE = '__none__';

function Field({
  label,
  htmlFor,
  required,
  children,
  className,
}: {
  label: string;
  htmlFor?: string;
  required?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`space-y-1.5 ${className ?? ''}`}>
      <Label htmlFor={htmlFor}>
        {label}
        {required ? (
          <span className="text-destructive" aria-hidden>
            {' '}
            *
          </span>
        ) : null}
      </Label>
      {children}
    </div>
  );
}

/**
 * Создание и изменение филиала (ТЗ 2.1.14). Тип определяется организацией-владельцем: список
 * организаций — только из области прав пользователя; сервер проверяет всё повторно.
 */
export function BranchFormDialog({
  open,
  onOpenChange,
  branch,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  branch?: BranchDetail;
}) {
  const m = useMessages().br;
  const f = m.form;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState(branch?.name ?? '');
  const [type, setType] = useState<BranchType>(branch?.type ?? 'OWN');
  const [organizationId, setOrganizationId] = useState(branch?.organization.id ?? '');
  const [city, setCity] = useState(branch?.city ?? '');
  const [address, setAddress] = useState(branch?.address ?? '');
  const [latitude, setLatitude] = useState(branch?.latitude ?? '');
  const [longitude, setLongitude] = useState(branch?.longitude ?? '');
  const [phone, setPhone] = useState(branch?.phone ?? '');
  const [email, setEmail] = useState(branch?.email ?? '');
  const [contactPerson, setContactPerson] = useState(branch?.contactPerson ?? '');
  const [administratorId, setAdministratorId] = useState(branch?.administrator?.id ?? NONE);
  const [comment, setComment] = useState(branch?.comment ?? '');
  const [restrictedMessage, setRestrictedMessage] = useState<string | null>(null);
  const [hours, setHours] = useState<WeeklySchedule>(branch?.workingHours ?? []);

  const organizations = useQuery({
    queryKey: ['branch-organizations', type],
    queryFn: () => branchesApi.organizations(type),
    enabled: open && !branch,
  });
  const effectiveOrg =
    organizationId ||
    (!branch && organizations.data?.length === 1 ? organizations.data[0]!.id : '');
  const candidates = useQuery({
    queryKey: ['branch-admin-candidates', effectiveOrg, branch?.id ?? null],
    queryFn: () => branchesApi.administratorCandidates(effectiveOrg, branch?.id),
    enabled: open && Boolean(effectiveOrg),
  });

  const body = {
    name: name.trim(),
    city: city.trim() || null,
    address: address.trim() || null,
    latitude: latitude.trim() || null,
    longitude: longitude.trim() || null,
    phone: phone.trim() || null,
    email: email.trim() || null,
    contactPerson: contactPerson.trim() || null,
    administratorId: administratorId === NONE ? null : administratorId,
    comment: comment.trim() || null,
    workingHours: hours.length ? hours : null,
  };
  const mutation = useMutation({
    mutationFn: () =>
      branch
        ? branchesApi.update(branch.id, body)
        : branchesApi.create({ ...body, organizationId: effectiveOrg, type }),
    onSuccess: (saved) => {
      queryClient.setQueryData(['branches', saved.id], saved);
      void queryClient.invalidateQueries({ queryKey: ['branches'] });
      toast.success(branch ? f.saved : f.created);
      onOpenChange(false);
      if (!branch) void navigate(`/branches/${saved.id}`);
    },
    onError: (error) => {
      const e = toApiError(error);
      // Ограниченный режим франчайзи (ТЗ 2.5.18): понятное сообщение в форме, а не только всплывающее уведомление.
      if (e.code === 'FRANCHISE_RESTRICTED') setRestrictedMessage(e.message);
      else toast.error(e.message);
    },
  });
  const franchiseOrgId = !branch && type === 'FRANCHISE' ? effectiveOrg : '';
  const restriction = useRestriction(franchiseOrgId || undefined, Boolean(franchiseOrgId));
  const restricted = restriction.data?.restricted === true;
  const valid = name.trim() && (branch || effectiveOrg);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{branch ? f.editTitle : f.createTitle}</DialogTitle>
          <DialogDescription>{f.organizationHint}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={f.name} htmlFor="branch-name" required className="sm:col-span-2">
            <Input
              id="branch-name"
              maxLength={255}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          {!branch ? (
            <>
              <Field label={f.type} required>
                <Select
                  value={type}
                  onValueChange={(v) => {
                    setType(v as BranchType);
                    setOrganizationId('');
                    setAdministratorId(NONE);
                  }}
                >
                  <SelectTrigger className="w-full" aria-label={f.type}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {BRANCH_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {BRANCH_TYPE_LABELS[t]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label={f.organization} required>
                <Select
                  value={effectiveOrg}
                  onValueChange={(v) => {
                    setOrganizationId(v);
                    setAdministratorId(NONE);
                  }}
                >
                  <SelectTrigger className="w-full" aria-label={f.organization}>
                    <SelectValue placeholder="—" />
                  </SelectTrigger>
                  <SelectContent>
                    {(organizations.data ?? []).map((o) => (
                      <SelectItem key={o.id} value={o.id}>
                        {o.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {organizations.data && organizations.data.length === 0 ? (
                  <p className="text-xs text-amber-700">{f.noOrganizations}</p>
                ) : null}
              </Field>
            </>
          ) : null}
          <Field label={f.city} htmlFor="branch-city">
            <Input
              id="branch-city"
              maxLength={120}
              value={city}
              onChange={(e) => setCity(e.target.value)}
            />
          </Field>
          <Field label={f.address} htmlFor="branch-address">
            <Input
              id="branch-address"
              maxLength={500}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
          </Field>
          <Field label={f.latitude} htmlFor="branch-lat">
            <Input
              id="branch-lat"
              inputMode="decimal"
              placeholder="43.238949"
              value={latitude}
              onChange={(e) => setLatitude(e.target.value.replace(',', '.'))}
            />
          </Field>
          <Field label={f.longitude} htmlFor="branch-lng">
            <Input
              id="branch-lng"
              inputMode="decimal"
              placeholder="76.889709"
              value={longitude}
              onChange={(e) => setLongitude(e.target.value.replace(',', '.'))}
            />
          </Field>
          <Field label={f.phone} htmlFor="branch-phone">
            <Input
              id="branch-phone"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </Field>
          <Field label={f.email} htmlFor="branch-email">
            <Input
              id="branch-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <Field label={f.contactPerson} htmlFor="branch-contact">
            <Input
              id="branch-contact"
              maxLength={255}
              value={contactPerson}
              onChange={(e) => setContactPerson(e.target.value)}
            />
          </Field>
          <Field label={f.administrator}>
            <Select
              value={administratorId}
              onValueChange={setAdministratorId}
              disabled={!effectiveOrg}
            >
              <SelectTrigger className="w-full" aria-label={f.administrator}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>{f.noAdministrator}</SelectItem>
                {(candidates.data ?? []).map((u) => (
                  <SelectItem key={u.id} value={u.id}>
                    {u.fullName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <div className="space-y-1 sm:col-span-2">
            <WeeklyScheduleEditor label={f.workingHours} value={hours} onChange={setHours} />
            <p className="text-xs text-muted-foreground">{f.workingHoursHint}</p>
          </div>
          <Field label={f.comment} htmlFor="branch-comment" className="sm:col-span-2">
            <Textarea
              id="branch-comment"
              rows={2}
              maxLength={2000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </Field>
        </div>
        {franchiseOrgId ? (
          <div className="space-y-2">
            <RestrictionBanner organizationId={franchiseOrgId} compact />
          </div>
        ) : null}
        {restrictedMessage && !restricted ? (
          <div
            role="alert"
            className="space-y-1 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-900"
            data-testid="branch-restricted-error"
          >
            <p className="font-semibold">{m.restricted.title}</p>
            <p>{restrictedMessage}</p>
            {franchiseOrgId ? (
              <Link to={`/franchise/${franchiseOrgId}?tab=reports`} className="underline">
                {m.restricted.link}
              </Link>
            ) : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {f.cancel}
          </Button>
          <Button
            disabled={!valid || mutation.isPending || restricted}
            onClick={() => mutation.mutate()}
            data-testid="branch-submit"
          >
            {f.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
