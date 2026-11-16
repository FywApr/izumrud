import { AUTH_COOKIES, CSRF_HEADER } from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  WEB_ORIGIN,
  cookieHeader,
  createTestApp,
  createUser,
  login,
  parseCookies,
  resetDatabase,
  seedCatalog,
  type TestApp,
} from './support/test-app.js';

const ADMIN_EMAIL = 'admin@example.test';

describe('Auth (integration)', () => {
  let t: TestApp;
  const http = () => request(t.app.getHttpServer());

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma);
    await createUser(t.prisma, { email: ADMIN_EMAIL, role: 'system_admin', scopeType: 'NETWORK' });
  });

  it('login выдаёт access token в теле и refresh token только в HttpOnly cookie', async () => {
    const response = await http()
      .post('/api/v1/auth/login')
      .set('Origin', WEB_ORIGIN)
      .send({ email: 'ADMIN@example.test', password: 'Test-Password-0001' })
      .expect(200);

    expect(response.body).toMatchObject({ tokenType: 'Bearer', expiresIn: 900 });
    expect(typeof response.body.accessToken).toBe('string');
    expect(JSON.stringify(response.body)).not.toContain('refresh');

    const setCookie = response.headers['set-cookie'] as unknown as string[];
    const refreshCookie = setCookie.find((c) => c.startsWith(`${AUTH_COOKIES.REFRESH}=`));
    const csrfCookie = setCookie.find((c) => c.startsWith(`${AUTH_COOKIES.CSRF}=`));
    expect(refreshCookie).toMatch(/HttpOnly/i);
    expect(refreshCookie).toMatch(/SameSite=Strict/i);
    expect(refreshCookie).toMatch(/Secure/i);
    expect(refreshCookie).toMatch(/Path=\/api\/v1\/auth/);
    expect(csrfCookie).not.toMatch(/HttpOnly/i);

    // В БД хранится только хэш токена
    const token = parseCookies(setCookie)[AUTH_COOKIES.REFRESH] ?? '';
    const sessions = await t.prisma.refreshSession.findMany();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.tokenHash).not.toContain(token.split('.')[1] ?? '');

    const audit = await t.prisma.auditLog.findMany({ where: { action: 'auth.login' } });
    expect(audit).toHaveLength(1);
  });

  it('неверный пароль, неизвестный и заблокированный пользователь получают одинаковый ответ', async () => {
    await createUser(t.prisma, { email: 'blocked@example.test', status: 'BLOCKED', role: 'coach' });
    for (const body of [
      { email: ADMIN_EMAIL, password: 'wrong-password-000' },
      { email: 'nobody@example.test', password: 'Test-Password-0001' },
      { email: 'blocked@example.test', password: 'Test-Password-0001' },
    ]) {
      const response = await http().post('/api/v1/auth/login').send(body).expect(401);
      expect(response.body).toMatchObject({ statusCode: 401, code: 'INVALID_CREDENTIALS' });
    }
  });

  it('ошибки валидации возвращаются в едином формате без значений полей', async () => {
    const response = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'not-an-email', password: 'secret-value', unexpected: true })
      .expect(400);
    expect(response.body.code).toBe('VALIDATION_ERROR');
    expect(response.body.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'email' }),
        expect.objectContaining({ field: 'unexpected' }),
      ]),
    );
    expect(JSON.stringify(response.body)).not.toContain('secret-value');
    expect(response.body.requestId).toBeTruthy();
  });

  it('login с чужого Origin отклоняется', async () => {
    const response = await http()
      .post('/api/v1/auth/login')
      .set('Origin', 'https://attacker.example')
      .send({ email: ADMIN_EMAIL, password: 'Test-Password-0001' })
      .expect(403);
    expect(response.body.code).toBe('CSRF_TOKEN_INVALID');
  });

  it('/auth/me требует access token и возвращает профиль с разрешениями и областью', async () => {
    await http().get('/api/v1/auth/me').expect(401);
    await http()
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer invalid.token.value')
      .expect(401);

    const session = await login(t.app, ADMIN_EMAIL);
    const response = await http()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${session.accessToken}`)
      .expect(200);
    expect(response.body).toMatchObject({ email: ADMIN_EMAIL, status: 'ACTIVE' });
    expect(response.body.permissions).toContain('audit.read');
    expect(response.body.assignments[0]).toMatchObject({
      scopeType: 'NETWORK',
      role: { code: 'system_admin' },
    });
    expect(response.body).not.toHaveProperty('passwordHash');
  });

  it('refresh требует CSRF-токен и ротирует refresh token', async () => {
    const session = await login(t.app, ADMIN_EMAIL);
    const cookies = cookieHeader({
      [AUTH_COOKIES.REFRESH]: session.refresh,
      [AUTH_COOKIES.CSRF]: session.csrf,
    });

    const noCsrf = await http().post('/api/v1/auth/refresh').set('Cookie', cookies).expect(403);
    expect(noCsrf.body.code).toBe('CSRF_TOKEN_INVALID');
    await http()
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookies)
      .set(CSRF_HEADER, 'wrong')
      .expect(403);

    const refreshed = await http()
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookies)
      .set(CSRF_HEADER, session.csrf)
      .set('Origin', WEB_ORIGIN)
      .expect(200);
    const rotated = parseCookies(refreshed.headers['set-cookie'] as unknown as string[]);
    expect(rotated[AUTH_COOKIES.REFRESH]).toBeTruthy();
    expect(rotated[AUTH_COOKIES.REFRESH]).not.toBe(session.refresh);
    await http()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${refreshed.body.accessToken}`)
      .expect(200);
  });

  it('повторное использование ротированного refresh token отзывает всё семейство сессий', async () => {
    const session = await login(t.app, ADMIN_EMAIL);
    const oldCookies = cookieHeader({
      [AUTH_COOKIES.REFRESH]: session.refresh,
      [AUTH_COOKIES.CSRF]: session.csrf,
    });
    const refreshed = await http()
      .post('/api/v1/auth/refresh')
      .set('Cookie', oldCookies)
      .set(CSRF_HEADER, session.csrf)
      .expect(200);

    // Имитируем, что окно гонки вкладок прошло.
    await t.prisma.refreshSession.updateMany({
      where: { rotatedAt: { not: null } },
      data: { rotatedAt: new Date(Date.now() - 60_000) },
    });

    const reuse = await http()
      .post('/api/v1/auth/refresh')
      .set('Cookie', oldCookies)
      .set(CSRF_HEADER, session.csrf)
      .expect(401);
    expect(reuse.body.code).toBe('SESSION_EXPIRED');

    // Новый access token тоже перестаёт приниматься: семейство отозвано.
    await http()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${refreshed.body.accessToken}`)
      .expect(401);
    const active = await t.prisma.refreshSession.count({ where: { revokedAt: null } });
    expect(active).toBe(0);
    expect(
      await t.prisma.auditLog.count({ where: { action: 'auth.refresh_reuse_detected' } }),
    ).toBe(1);
  });

  it('повтор токена в окне гонки вкладок не отзывает сессию', async () => {
    const session = await login(t.app, ADMIN_EMAIL);
    const oldCookies = cookieHeader({
      [AUTH_COOKIES.REFRESH]: session.refresh,
      [AUTH_COOKIES.CSRF]: session.csrf,
    });
    const refreshed = await http()
      .post('/api/v1/auth/refresh')
      .set('Cookie', oldCookies)
      .set(CSRF_HEADER, session.csrf)
      .expect(200);
    const race = await http()
      .post('/api/v1/auth/refresh')
      .set('Cookie', oldCookies)
      .set(CSRF_HEADER, session.csrf)
      .expect(401);
    expect(race.headers['set-cookie']).toBeUndefined();
    await http()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${refreshed.body.accessToken}`)
      .expect(200);
  });

  it('logout отзывает сессию: access token и refresh token перестают работать', async () => {
    const session = await login(t.app, ADMIN_EMAIL);
    const cookies = cookieHeader({
      [AUTH_COOKIES.REFRESH]: session.refresh,
      [AUTH_COOKIES.CSRF]: session.csrf,
    });

    const response = await http()
      .post('/api/v1/auth/logout')
      .set('Cookie', cookies)
      .set(CSRF_HEADER, session.csrf)
      .expect(204);
    const cleared = (response.headers['set-cookie'] as unknown as string[]).join(';');
    expect(cleared).toContain(`${AUTH_COOKIES.REFRESH}=;`);

    await http()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${session.accessToken}`)
      .expect(401);
    await http()
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookies)
      .set(CSRF_HEADER, session.csrf)
      .expect(401);
    expect(await t.prisma.auditLog.count({ where: { action: 'auth.logout' } })).toBe(1);
  });

  it('logout-all отзывает все сессии пользователя', async () => {
    const first = await login(t.app, ADMIN_EMAIL);
    const second = await login(t.app, ADMIN_EMAIL);
    await http()
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${second.accessToken}`)
      .expect(204);
    await http()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${first.accessToken}`)
      .expect(401);
    await http()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${second.accessToken}`)
      .expect(401);
  });

  it('блокировка пользователя немедленно закрывает доступ по выданному access token', async () => {
    const session = await login(t.app, ADMIN_EMAIL);
    await t.prisma.user.update({ where: { email: ADMIN_EMAIL }, data: { status: 'BLOCKED' } });
    await http()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${session.accessToken}`)
      .expect(401);
  });

  it('журнал аудита неизменяем на уровне БД', async () => {
    await login(t.app, ADMIN_EMAIL);
    await expect(t.prisma.auditLog.updateMany({ data: { action: 'tampered' } })).rejects.toThrow();
    await expect(t.prisma.auditLog.deleteMany()).rejects.toThrow();
  });
});
