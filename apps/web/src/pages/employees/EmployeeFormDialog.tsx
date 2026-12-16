import { zodResolver } from '@hookform/resolvers/zod';
import { EMPLOYEE_WORK_FORMATS, PERMISSIONS, type EmployeeDetailView } from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { FormField } from '@/components/common/FormField';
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
import { employeesApi, type CreateEmployeeInput } from '@/shared/api/employees-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { FieldSelect } from './FieldSelect';
import { ManagerPicker, type PickedEmployee } from './ManagerPicker';
import { employeeFormSchema, type EmployeeFormValues } from './employee-form-schema';
import { useBranchOptions, useDepartmentOptions, usePositionOptions } from './employee-queries';

/**
 * Приём и редактирование сотрудника (ТЗ 2.3.1–2.3.2). Создание включает первое назначение;
 * филиал, должность, подразделение и руководитель в карточке меняются только назначением.
 * Проверка прав и области повторяется на сервере.
 */
export function EmployeeFormDialog({
  open,
  onOpenChange,
  employee,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employee?: EmployeeDetailView;
}) {
  const m = useMessages();
  const f = m.emp.form;
  const mode = employee ? 'edit' : 'create';
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const schema = useMemo(() => employeeFormSchema(m, mode), [m, mode]);
  const branches = useBranchOptions(PERMISSIONS.EMPLOYEES_MANAGE);
  const departments = useDepartmentOptions('ACTIVE');
  const positions = usePositionOptions('ACTIVE');
  const [manager, setManager] = useState<PickedEmployee | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const contactsLocked = mode === 'edit' && employee?.contactsHidden === true;

  const form = useForm<EmployeeFormValues>({
    resolver: zodResolver(schema),
    // Ошибки — после ухода из поля или попытки сохранить; кнопка не блокируется молча.
    mode: 'onTouched',
    defaultValues: {
      lastName: employee?.lastName ?? '',
      firstName: employee?.firstName ?? '',
      middleName: employee?.middleName ?? '',
      personnelNumber: employee?.personnelNumber ?? '',
      phone: employee?.phone ?? '',
      email: employee?.email ?? '',
      birthDate: employee?.birthDate?.slice(0, 10) ?? '',
      workFormat: employee?.workFormat ?? '',
      hiredOn: employee?.hiredOn?.slice(0, 10) ?? '',
      branchId: '',
      departmentId: '',
      positionId: '',
      managerEmployeeId: '',
      status: employee?.status === 'ON_LEAVE' ? 'ON_LEAVE' : 'ACTIVE',
    },
  });
  const { register, handleSubmit, control, setValue, setError, formState } = form;
  const { errors, submitCount } = formState;
  const showErrorSummary = submitCount > 0 && Object.keys(errors).length > 0;

  const onlyBranch = branches.data?.length === 1 ? branches.data[0]?.id : undefined;
  useEffect(() => {
    if (mode === 'create' && onlyBranch && form.getValues('branchId') === '') {
      setValue('branchId', onlyBranch, { shouldValidate: true });
    }
  }, [mode, onlyBranch, form, setValue]);

  const mutation = useMutation({
    mutationFn: async (v: EmployeeFormValues) => {
      if (employee) {
        return employeesApi.update(employee.id, {
          lastName: v.lastName,
          firstName: v.firstName,
          middleName: v.middleName || null,
          ...(v.personnelNumber ? { personnelNumber: v.personnelNumber } : {}),
          ...(contactsLocked ? {} : { phone: v.phone || null, email: v.email || null }),
          birthDate: v.birthDate || null,
          workFormat: v.workFormat || null,
          hiredOn: v.hiredOn,
          ...(employee.status === 'DISMISSED' ? {} : { status: v.status }),
        });
      }
      const body: CreateEmployeeInput = {
        lastName: v.lastName,
        firstName: v.firstName,
        middleName: v.middleName || undefined,
        personnelNumber: v.personnelNumber || undefined,
        phone: v.phone || undefined,
        email: v.email || undefined,
        birthDate: v.birthDate || undefined,
        workFormat: v.workFormat || undefined,
        hiredOn: v.hiredOn,
        branchId: v.branchId,
        departmentId: v.departmentId || undefined,
        positionId: v.positionId,
        managerEmployeeId: v.managerEmployeeId || undefined,
      };
      return employeesApi.create(body);
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
      toast.success(employee ? f.saved : f.created);
      onOpenChange(false);
      if (!employee) navigate(`/employees/${saved.id}`);
    },
    onError: (error) => {
      const apiError = toApiError(error);
      for (const issue of apiError.details ?? []) {
        if (issue.field in form.getValues()) {
          setError(issue.field as keyof EmployeeFormValues, {
            message: issue.messages.join('. '),
          });
        }
      }
      setServerError(apiError.message);
    },
  });

  const text = (
    name: keyof EmployeeFormValues,
    label: string,
    opts: Record<string, unknown> = {},
  ) => (
    <FormField
      label={label}
      error={errors[name]}
      required={opts.required === true}
      description={opts.description as string | undefined}
    >
      <Input
        type={(opts.type as string | undefined) ?? 'text'}
        autoComplete="off"
        disabled={opts.disabled === true}
        {...register(name)}
      />
    </FormField>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !mutation.isPending && onOpenChange(next)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{employee ? f.editTitle : f.createTitle}</DialogTitle>
          <DialogDescription>{employee ? f.assignmentHint : f.createDescription}</DialogDescription>
        </DialogHeader>
        <form
          id="employee-form"
          noValidate
          onSubmit={handleSubmit((v) => {
            setServerError(null);
            mutation.mutate(v);
          })}
          className="grid gap-3 sm:grid-cols-2"
        >
          {text('lastName', f.lastName, { required: true })}
          {text('firstName', f.firstName, { required: true })}
          {text('middleName', f.middleName)}
          {text('personnelNumber', f.personnelNumber, {
            description: mode === 'create' ? f.personnelNumberHint : undefined,
          })}
          {text('phone', f.phone, { type: 'tel', disabled: contactsLocked })}
          {text('email', f.email, { type: 'email', disabled: contactsLocked })}
          {contactsLocked ? (
            <p className="text-xs text-muted-foreground sm:col-span-2">{f.contactsReadonly}</p>
          ) : null}
          {text('birthDate', f.birthDate, { type: 'date' })}
          <Controller
            control={control}
            name="workFormat"
            render={({ field }) => (
              <FormField label={f.workFormat} error={errors.workFormat}>
                <FieldSelect
                  value={field.value}
                  onChange={field.onChange}
                  emptyLabel={f.notSet}
                  options={EMPLOYEE_WORK_FORMATS.map((w) => ({
                    value: w,
                    label: m.emp.workFormat[w],
                  }))}
                />
              </FormField>
            )}
          />
          {text('hiredOn', f.hiredOn, { type: 'date', required: true })}
          {mode === 'edit' && employee?.status !== 'DISMISSED' ? (
            <Controller
              control={control}
              name="status"
              render={({ field }) => (
                <FormField label={f.status} description={f.statusHint}>
                  <FieldSelect
                    value={field.value}
                    onChange={field.onChange}
                    options={(['ACTIVE', 'ON_LEAVE'] as const).map((s) => ({
                      value: s,
                      label: m.emp.status[s],
                    }))}
                  />
                </FormField>
              )}
            />
          ) : null}
          {mode === 'create' ? (
            <>
              <Controller
                control={control}
                name="branchId"
                render={({ field }) => (
                  <FormField label={f.branch} required error={errors.branchId}>
                    <FieldSelect
                      value={field.value}
                      onChange={field.onChange}
                      placeholder={f.placeholder}
                      options={(branches.data ?? []).map((b) => ({ value: b.id, label: b.name }))}
                    />
                  </FormField>
                )}
              />
              <Controller
                control={control}
                name="positionId"
                render={({ field }) => (
                  <FormField label={f.position} required error={errors.positionId}>
                    <FieldSelect
                      value={field.value}
                      onChange={field.onChange}
                      placeholder={f.placeholder}
                      options={(positions.data ?? []).map((p) => ({ value: p.id, label: p.name }))}
                    />
                  </FormField>
                )}
              />
              <Controller
                control={control}
                name="departmentId"
                render={({ field }) => (
                  <FormField label={f.department}>
                    <FieldSelect
                      value={field.value}
                      onChange={field.onChange}
                      emptyLabel={f.noDepartment}
                      options={(departments.data ?? []).map((d) => ({
                        value: d.id,
                        label: d.name,
                      }))}
                    />
                  </FormField>
                )}
              />
              <div className="space-y-1.5">
                <span className="text-sm leading-none font-medium">{f.manager}</span>
                <ManagerPicker
                  value={manager}
                  onChange={(next) => {
                    setManager(next);
                    setValue('managerEmployeeId', next?.id ?? '');
                  }}
                  label={f.managerSearch}
                />
              </div>
            </>
          ) : null}
        </form>
        {serverError ? (
          <p role="alert" className="text-sm font-medium text-destructive">
            {serverError}
          </p>
        ) : null}
        {showErrorSummary ? (
          <p role="alert" className="text-sm font-medium text-destructive">
            {f.fixErrors}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={mutation.isPending}
            onClick={() => onOpenChange(false)}
          >
            {m.common.cancel}
          </Button>
          <Button type="submit" form="employee-form" disabled={mutation.isPending}>
            {employee ? f.submitEdit : f.submitCreate}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
