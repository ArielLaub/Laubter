<script lang="ts">
  import '../app.css';
  import { page } from '$app/state';
  import { init, connected } from '#lib/stores/websocket.ts';
  import { authenticated, username, checkAuth, login, logout } from '#lib/stores/auth.ts';
  import { onMount } from 'svelte';
  import { LayoutDashboard, Wifi, Users, Shield, ShieldCheck, Lock, Settings, Server, Menu, X, BarChart3, ScrollText, LogOut, Sun, Moon, Activity, Network } from '@lucide/svelte';
  import { toasts } from '#lib/stores/toast.ts';
  import { theme, toggleTheme, applyTheme } from '#lib/stores/theme.ts';

  let { children } = $props();
  let mobileOpen = $state(false);
  let loginLoading = $state(false);
  let loginError = $state('');
  let loginUser = $state('root');
  let loginPass = $state('');
  let authChecked = $state(false);

  // Apply theme on mount and whenever it changes
  $effect(() => { applyTheme($theme); });

  onMount(async () => {
    applyTheme($theme);
    await checkAuth();
    authChecked = true;
    if ($authenticated) init();
  });

  async function handleLogin() {
    loginLoading = true;
    loginError = '';
    const result = await login(loginUser, loginPass);
    if (result.ok) {
      init();
    } else {
      loginError = result.error ?? 'Login failed';
    }
    loginLoading = false;
  }

  async function handleLogout() {
    await logout();
  }

  const nav = [
    { href: '/', label: 'Dashboard', icon: LayoutDashboard },
    { href: '/cluster', label: 'Cluster', icon: Network },
    { href: '/statistics', label: 'Statistics', icon: BarChart3 },
    { href: '/mesh', label: 'AiMesh', icon: Wifi },
    { href: '/clients', label: 'Clients', icon: Users },
    { href: '/dhcp', label: 'DHCP & DNS', icon: Server },
    { href: '/adguard', label: 'AdGuard Home', icon: ShieldCheck },
    { href: '/firewall', label: 'Firewall', icon: Shield },
    { href: '/vpn', label: 'VPN', icon: Lock },
    { href: '/diagnostics', label: 'Diagnostics', icon: Activity },
    { href: '/log', label: 'Log', icon: ScrollText },
    { href: '/settings', label: 'Settings', icon: Settings },
  ];

  $effect(() => {
    page.url.pathname;
    mobileOpen = false;
  });
</script>

{#if !authChecked}
  <div class="h-screen flex items-center justify-center bg-[var(--color-surface-900)]">
    <div class="text-[var(--color-text-muted)]">Loading...</div>
  </div>
{:else if !$authenticated}
  <!-- Login -->
  <div class="h-screen flex items-center justify-center bg-[var(--color-surface-900)]">
    <div class="w-full max-w-sm p-8">
      <div class="text-center mb-8">
        <div class="w-12 h-12 rounded-2xl bg-[var(--color-accent)] mx-auto mb-4 flex items-center justify-center">
          <LayoutDashboard size={24} class="text-white" />
        </div>
        <h1 class="text-xl font-semibold text-[var(--color-text-primary)]">Laubter</h1>
        <p class="text-sm text-[var(--color-text-muted)] mt-1">Sign in to continue</p>
      </div>

      <form class="space-y-4" onsubmit={(e) => { e.preventDefault(); handleLogin(); }}>
        <div>
          <label class="block text-[11px] text-[var(--color-text-muted)] mb-1.5 uppercase tracking-wider font-medium">Username</label>
          <input class="w-full px-4 py-2.5 bg-[var(--color-surface-700)] border border-[var(--color-border)] rounded-xl text-[var(--color-text-primary)] text-sm outline-none focus:border-[var(--color-accent)] transition-colors"
            bind:value={loginUser} />
        </div>
        <div>
          <label class="block text-[11px] text-[var(--color-text-muted)] mb-1.5 uppercase tracking-wider font-medium">Password</label>
          <input type="password" class="w-full px-4 py-2.5 bg-[var(--color-surface-700)] border border-[var(--color-border)] rounded-xl text-[var(--color-text-primary)] text-sm outline-none focus:border-[var(--color-accent)] transition-colors"
            bind:value={loginPass} autofocus />
        </div>

        {#if loginError}
          <div class="text-xs text-[var(--color-danger)] bg-[rgba(255,69,58,0.08)] px-3 py-2 rounded-xl">{loginError}</div>
        {/if}

        <button type="submit" class="w-full py-2.5 bg-[var(--color-accent)] text-white rounded-xl text-sm font-medium hover:brightness-110 transition-all disabled:opacity-50"
          disabled={loginLoading}>
          {loginLoading ? 'Signing in...' : 'Sign In'}
        </button>
      </form>
    </div>
  </div>
{:else}
  <!-- App shell -->
  <div class="flex h-screen overflow-hidden">
    <!-- Mobile header -->
    <div class="fixed top-0 left-0 right-0 h-14 bg-[var(--color-surface-800)]/80 backdrop-blur-xl border-b border-[var(--color-border)] flex items-center px-4 gap-3 z-40 lg:hidden">
      <button class="p-1 text-[var(--color-text-muted)]" onclick={() => mobileOpen = !mobileOpen}>
        {#if mobileOpen}<X size={22} />{:else}<Menu size={22} />{/if}
      </button>
      <span class="text-sm font-semibold text-[var(--color-text-primary)]">Laubter</span>
      <div class="ml-auto flex items-center gap-2 text-[11px] text-[var(--color-text-muted)]">
        <div class="w-1.5 h-1.5 rounded-full {$connected ? 'bg-[var(--color-success)]' : 'bg-[var(--color-danger)]'}"></div>
        {$connected ? 'Live' : '...'}
      </div>
    </div>

    {#if mobileOpen}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="fixed inset-0 bg-black/50 backdrop-blur-sm z-40 lg:hidden" onclick={() => mobileOpen = false}></div>
    {/if}

    <!-- Sidebar -->
    <nav class="sidebar fixed lg:static top-0 left-0 bottom-0 flex-shrink-0 bg-[var(--color-surface-800)] border-r border-[var(--color-border)] flex flex-col z-50 shadow-[var(--shadow-lg)]
      w-56 lg:w-[68px] lg:hover:w-56 transition-all duration-200 {mobileOpen ? 'translate-x-0' : '-translate-x-full'} lg:translate-x-0">

      <!-- Logo -->
      <div class="h-14 flex items-center gap-3 px-[18px] border-b border-[var(--color-border)] flex-shrink-0 overflow-hidden">
        <div class="w-8 h-8 rounded-xl bg-[var(--color-accent)] flex items-center justify-center flex-shrink-0">
          <LayoutDashboard size={16} class="text-white" />
        </div>
        <span class="nav-label text-sm font-semibold text-[var(--color-text-primary)] whitespace-nowrap">Laubter</span>
      </div>

      <!-- Nav items -->
      <div class="flex-1 py-2 flex flex-col gap-0.5 px-2 overflow-y-auto overflow-x-hidden">
        {#each nav as item}
          {@const active = page.url.pathname === item.href || (item.href !== '/' && page.url.pathname.startsWith(item.href))}
          <a href={item.href}
            class="flex items-center gap-3 px-3 py-2 rounded-xl text-[13px] font-medium transition-all duration-150 group relative
              {active
                ? 'bg-[var(--color-accent)]/12 text-[var(--color-accent-light)]'
                : 'text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-700)]'}">
            <div class="flex-shrink-0 w-5 flex items-center justify-center">
              <item.icon size={18} strokeWidth={active ? 2 : 1.5} />
            </div>
            <span class="nav-label whitespace-nowrap">{item.label}</span>
            {#if active}
              <div class="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-4 rounded-r-full bg-[var(--color-accent)]"></div>
            {/if}
          </a>
        {/each}
      </div>

      <!-- Footer -->
      <div class="px-2 py-2 border-t border-[var(--color-border)] flex items-center gap-1 overflow-hidden">
        <div class="flex items-center gap-2 px-3 py-2 flex-1 min-w-0">
          <div class="w-1.5 h-1.5 rounded-full flex-shrink-0 {$connected ? 'bg-[var(--color-success)]' : 'bg-[var(--color-danger)]'}"></div>
          <span class="nav-label text-[11px] text-[var(--color-text-muted)] whitespace-nowrap">{$connected ? 'Connected' : 'Offline'}</span>
        </div>
        <button class="p-2 rounded-xl text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-700)] transition-colors flex-shrink-0" title="{$theme === 'dark' ? 'Light mode' : 'Dark mode'}"
          onclick={toggleTheme}>
          {#if $theme === 'dark'}<Sun size={14} />{:else}<Moon size={14} />{/if}
        </button>
        <button class="p-2 rounded-xl text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-700)] transition-colors flex-shrink-0" title="Sign out ({$username})"
          onclick={handleLogout}>
          <LogOut size={14} />
        </button>
      </div>
    </nav>

    <main class="flex-1 overflow-y-auto bg-[var(--color-surface-900)] pt-14 lg:pt-0">
      <div class="max-w-7xl mx-auto p-4 lg:p-6">
        {@render children()}
      </div>
    </main>
  </div>

  <!-- Toast notifications -->
  {#if $toasts.length > 0}
    <div class="fixed bottom-4 right-4 z-[100] flex flex-col gap-2">
      {#each $toasts as t (t.id)}
        <div class="px-4 py-3 rounded-xl shadow-lg text-sm font-medium min-w-[200px] animate-slide-up backdrop-blur-lg
          {t.type === 'success' ? 'bg-[var(--color-success)]/90 text-white' : t.type === 'error' ? 'bg-[var(--color-danger)]/90 text-white' : 'bg-[var(--color-surface-700)]/90 text-white border border-[var(--color-border)]'}">
          {t.message}
        </div>
      {/each}
    </div>
  {/if}
{/if}

<style>
  @keyframes slide-up { from { transform: translateY(20px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
  .animate-slide-up { animation: slide-up 200ms ease-out; }

  /* Sidebar collapse/expand */
  .sidebar .nav-label {
    opacity: 1;
    transition: opacity 150ms ease;
  }
  @media (min-width: 1024px) {
    .sidebar:not(:hover) .nav-label {
      opacity: 0;
      pointer-events: none;
    }
  }
</style>
