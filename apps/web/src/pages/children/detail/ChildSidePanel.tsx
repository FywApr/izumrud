import { PARENT_RELATION_LABELS, PERMISSIONS, type ChildDetail } from '@izumrud/shared';
import { Mail, Phone, ReceiptText, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { initials } from '@/shared/lib/format';
import { ChildCrmCard } from './ChildCrmCard';
import { ClientWorkCard } from './ClientWorkCard';

export function PanelCard({
  icon: Icon,
  title,
  action,
  children,
}: {
  icon: typeof Users;
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="surface p-4 sm:p-5" aria-label={title}>
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2.5 text-base font-semibold">
          <span className="flex size-9 items-center justify-center rounded-xl bg-accent text-primary">
            <Icon className="size-4.5" aria-hidden />
          </span>
          {title}
        </h3>
        {action}
      </header>
      {children}
    </section>
  );
}

/**
 * Правая колонка карточки (макет ТЗ): родители/законные представители с быстрыми контактами
 * и блок оплат. Контакты видны только при праве parents.contacts.read.
 */
export function ChildSidePanel({
  child,
  showParents,
}: {
  child: ChildDetail;
  showParents: boolean;
}) {
  const m = useMessages();
  const { can } = useAuth();
  const p = m.cp.detail.parents;
  return (
    <div className="space-y-4">
      {showParents ? (
        <PanelCard
          icon={Users}
          title={p.panelTitle}
          action={
            <Button asChild variant="link" size="sm" className="px-0">
              <Link to="?tab=parents">{p.manage}</Link>
            </Button>
          }
        >
          {child.parents.length === 0 ? (
            <p className="text-sm text-muted-foreground">{p.empty}</p>
          ) : (
            <ul className="divide-y divide-border/60">
              {child.parents.map((parent) => (
                <li
                  key={parent.relationId}
                  className="flex items-start gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <Avatar className="size-11">
                    <AvatarFallback className="bg-accent text-sm font-semibold text-accent-foreground">
                      {initials(parent.fullName)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1 text-sm leading-snug">
                    <Link
                      to={`/parents/${parent.parentId}`}
                      className="font-semibold hover:text-primary hover:underline"
                    >
                      {parent.fullName}
                    </Link>
                    <p className="text-xs text-muted-foreground">
                      {PARENT_RELATION_LABELS[parent.relationshipType]}
                      {parent.isPrimaryContact ? ` · ${p.primary}` : ''}
                    </p>
                    {parent.contacts ? (
                      <>
                        <p className="tabular-nums">{parent.contacts.phone}</p>
                        {parent.contacts.email ? (
                          <p className="truncate text-muted-foreground">{parent.contacts.email}</p>
                        ) : null}
                      </>
                    ) : (
                      <p className="text-xs text-muted-foreground">{m.cp.parents.contactsHidden}</p>
                    )}
                  </div>
                  {parent.contacts ? (
                    <div className="flex shrink-0 gap-1">
                      <Button asChild variant="secondary" size="icon-sm" className="text-primary">
                        <a
                          href={`tel:${parent.contacts.phone}`}
                          aria-label={`${p.call}: ${parent.fullName}`}
                        >
                          <Phone aria-hidden />
                        </a>
                      </Button>
                      {parent.contacts.email ? (
                        <Button asChild variant="secondary" size="icon-sm" className="text-primary">
                          <a
                            href={`mailto:${parent.contacts.email}`}
                            aria-label={`${p.write}: ${parent.fullName}`}
                          >
                            <Mail aria-hidden />
                          </a>
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </PanelCard>
      ) : null}
      <ClientWorkCard child={child} />
      <ChildCrmCard child={child} />
      <PanelCard icon={ReceiptText} title={m.cp.detail.lastPayments}>
        {can(PERMISSIONS.FINANCE_READ) ? (
          <Link to={`/children/${child.id}?tab=finance`} className="text-sm text-primary underline">
            {m.cp.detail.paymentsOpenFinance}
          </Link>
        ) : (
          <p className="text-sm text-muted-foreground">{m.cp.detail.paymentsNoAccess}</p>
        )}
      </PanelCard>
    </div>
  );
}
