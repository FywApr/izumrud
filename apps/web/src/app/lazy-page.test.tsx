import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryRouter, Outlet, RouterProvider, useLocation } from 'react-router';
import { RouteErrorBoundary } from '@/components/app/RouteErrorBoundary';
import { RouteErrorPage } from '@/pages/NotFoundPage';
import { isChunkLoadError, lazyPage } from './lazy-page';
import { RouteSuspense } from './route-suspense';

function renderRoute(element: React.ReactNode) {
  const router = createMemoryRouter([{ path: '/', element, errorElement: <RouteErrorPage /> }]);
  return render(<RouterProvider router={router} />);
}

describe('ленивые маршруты', () => {
  afterEach(() => vi.restoreAllMocks());

  it('распознаёт ошибки загрузки чанка', () => {
    expect(
      isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: /a.js')),
    ).toBe(true);
    expect(isChunkLoadError(new TypeError('error loading dynamically imported module'))).toBe(true);
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('boom'))).toBe(false);
    expect(isChunkLoadError('Failed to fetch dynamically imported module')).toBe(false);
  });

  it('показывает загрузку, затем страницу с именованным экспортом', async () => {
    const Page = lazyPage(
      () => Promise.resolve({ DemoPage: () => <h1>Демо-страница</h1> }),
      'DemoPage',
    );
    renderRoute(
      <RouteSuspense>
        <Page />
      </RouteSuspense>,
    );
    expect(await screen.findByRole('heading', { name: 'Демо-страница' })).toBeInTheDocument();
  });

  it('при сбое загрузки чанка предлагает «Обновить страницу» и перезагружает окно', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    const Broken = lazyPage(
      () => Promise.reject(new TypeError('Failed to fetch dynamically imported module: /x.js')),
      'Nothing' as never,
    );
    renderRoute(
      <RouteSuspense>
        <Broken />
      </RouteSuspense>,
    );
    expect(await screen.findByText('Не удалось загрузить страницу')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Обновить страницу' }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    vi.unstubAllGlobals();
  });

  it('прочие ошибки маршрута остаются общим сообщением', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const Broken = lazyPage(() => Promise.reject(new Error('boom')), 'Nothing' as never);
    renderRoute(
      <RouteSuspense>
        <Broken />
      </RouteSuspense>,
    );
    expect(await screen.findByText('Произошла непредвиденная ошибка')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Обновить страницу' })).not.toBeInTheDocument();
  });
});

describe('граница ошибок внутри оболочки', () => {
  afterEach(() => vi.restoreAllMocks());

  it('при сбое чанка меню остаётся, есть «Обновить страницу» и «На главную»', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const Broken = lazyPage(
      () => Promise.reject(new TypeError('Failed to fetch dynamically imported module: /x.js')),
      'Nothing' as never,
    );
    function Shell() {
      const location = useLocation();
      return (
        <div>
          <nav aria-label="Меню">Меню приложения</nav>
          <RouteErrorBoundary resetKey={location.pathname}>
            <RouteSuspense>
              <Outlet />
            </RouteSuspense>
          </RouteErrorBoundary>
        </div>
      );
    }
    const router = createMemoryRouter(
      [
        {
          path: '/',
          element: <Shell />,
          errorElement: <RouteErrorPage />,
          children: [
            { index: true, element: <h1>Главная</h1> },
            { path: 'broken', element: <Broken /> },
          ],
        },
      ],
      { initialEntries: ['/broken'] },
    );
    render(<RouterProvider router={router} />);
    expect(await screen.findByText('Не удалось загрузить страницу')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Меню' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Обновить страницу' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'На главную' }));
    expect(await screen.findByRole('heading', { name: 'Главная' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Меню' })).toBeInTheDocument();
  });
});
