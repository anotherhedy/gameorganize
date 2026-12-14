import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { Header } from './components/layout/Header';
import { GameCard } from './components/game/GameCard';
import { Search, Flame, Sparkles, Dices, X, ArrowUp, Loader2, Filter, Clock, ArrowUpDown, ChevronDown, Sliders, Database, CheckCircle2, Circle, Activity, AlertTriangle, RefreshCw, LogIn, LogOut, CircleUserRound } from 'lucide-react';
import { fetchGameStats, fetchWeeklyGameStats, incrementGameViews, fetchAllGames, fetchPendingCount, detectApiBase, fetchProfile, updateSolvedGames, getCachedGames, saveCachedGames } from './services/supabase/api';
import { GameData, GameSubmission, AdminRole } from './types';
import { PuffLoader } from 'react-spinners';
import { FloatingEntry } from './components/intel/FloatingEntry';
import { VirtuosoGrid } from 'react-virtuoso';
import { supabase } from './services/supabase/supabaseClient';

type OpenCCConverters = {
  t2s: (text: string) => string;
  s2t: (text: string) => string;
};

let openCCPromise: Promise<OpenCCConverters> | null = null;
function loadOpenCC(): Promise<OpenCCConverters> {
  if (!openCCPromise) {
    openCCPromise = import('opencc-js').then((OpenCC) => ({
      t2s: OpenCC.Converter({ from: 't', to: 'cn' }),
      s2t: OpenCC.Converter({ from: 'cn', to: 't' }),
    }));
  }
  return openCCPromise;
}

const IntelligenceWall = React.lazy(() =>
  import('./components/intel/IntelligenceWall').then(module => ({ default: module.IntelligenceWall }))
);
const AuthModal = React.lazy(() =>
  import('./components/auth/AuthModal').then(module => ({ default: module.AuthModal }))
);
const UserDashboard = React.lazy(() =>
  import('./components/auth/UserDashboard').then(module => ({ default: module.UserDashboard }))
);
const AdminCMS = React.lazy(() =>
  import('./components/admin/AdminCMS').then(module => ({ default: module.AdminCMS }))
);
const SubmitGameModal = React.lazy(() =>
  import('./components/game/SubmitGameModal').then(module => ({ default: module.SubmitGameModal }))
);

type SortOption = 'releaseDate' | 'views';
type DurationFilter = 'all' | '<1h' | '1h-3h' | '>3h';
type TabOption = 'all' | 'popular' | 'new';

const App: React.FC = () => {
  const initialCachedGames = useMemo(() => getCachedGames(), []);
  const [games, setGames] = useState<GameData[]>(() => initialCachedGames ?? []);
  const [user, setUser] = useState<any>(null);
  const [profile, setProfile] = useState<any>(null); // 新增：存放数据库里的用户信息
  const [solvedGameIds, setSolvedGameIds] = useState<Set<string>>(new Set<string>());
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isDashboardOpen, setIsDashboardOpen] = useState(false);
  const [isAdminCMSOpen, setIsAdminCMSOpen] = useState(false);
  const [isSubmitModalOpen, setIsSubmitModalOpen] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [gameToEdit, setGameToEdit] = useState<GameData | null>(null); // 新增：待编辑的游戏
  const [editingSubmission, setEditingSubmission] = useState<GameSubmission | null>(null); // 编辑已有投稿
  const [searchTerm, setSearchTerm] = useState('');
  const [converters, setConverters] = useState<OpenCCConverters | null>(null);
  const [gameStats, setGameStats] = useState<Record<string, number>>({});
  const [weeklyGameStats, setWeeklyGameStats] = useState<Record<string, number>>({});
  const [isWeeklyRankingWarmingUp, setIsWeeklyRankingWarmingUp] = useState(true);
  const [sortBy, setSortBy] = useState<SortOption>('releaseDate');
  const [durationFilter, setDurationFilter] = useState<DurationFilter>('all');
  const [solvedFilter, setSolvedFilter] = useState<'all' | 'played' | 'unplayed'>('all'); // 新增进度筛选状态
  const [tagsFilter, setTagsFilter] = useState<{ sound: boolean | null, jumpscare: boolean | null }>({
    sound: null,
    jumpscare: null
  });
  const [platformFilter, setPlatformFilter] = useState<{ pc: boolean | null, pe: boolean | null }>({
    pc: null,
    pe: null
  });
  const [randomGame, setRandomGame] = useState<GameData | null>(null);
  const [isPicking, setIsPicking] = useState(false);
  const [isLoading, setIsLoading] = useState(() => !initialCachedGames);
  const [initError, setInitError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [showIntelWall, setShowIntelWall] = useState(false);
  const [activeTab, setActiveTab] = useState<TabOption>('all');
  const resultsRef = useRef<HTMLDivElement>(null);
  // 随机抽取防连点：ref 同步标记，阻止多个入口（面板/弹窗重抽）在同帧内堆叠多个定时器
  const isPickingRef = useRef(false);
  const hasGamesRef = useRef((initialCachedGames?.length ?? 0) > 0);

  // 计算管理员角色：以 profiles.role 为唯一权威（该列已对用户只读，见 002_role_security.sql）
  // 不再回退 user_metadata.role（那是用户可自写的字段，且旧 metadata-only 管理员已由迁移搬到 profiles.role）
  const adminRole = useMemo((): AdminRole | null => {
    const role = profile?.role;
    if (role === 'admin' || role === 'normal_admin') return role;
    return null;
  }, [profile]);
  const isAdmin = adminRole !== null;
  const isSuperAdmin = adminRole === 'admin';

  // Use useCallback to prevent unnecessary re-renders of GameCard components
  const handleGamePlay = React.useCallback((id: string) => {
    const shouldUpdateWeekly = !isWeeklyRankingWarmingUp;
    // 乐观 +1，若远端 RPC 失败则回滚，避免前后端计数长期漂移
    setGameStats(prev => ({
      ...prev,
      [id]: (prev[id] || 0) + 1
    }));
    if (shouldUpdateWeekly) {
      setWeeklyGameStats(prev => ({
        ...prev,
        [id]: (prev[id] || 0) + 1
      }));
    }

    incrementGameViews(id).then((ok) => {
      if (!ok) {
        setGameStats(prev => ({
          ...prev,
          [id]: Math.max(0, (prev[id] || 1) - 1)
        }));
        if (shouldUpdateWeekly) {
          setWeeklyGameStats(prev => ({
            ...prev,
            [id]: Math.max(0, (prev[id] || 1) - 1)
          }));
        }
      }
    });
  }, [isWeeklyRankingWarmingUp]);

  // 仅在用户输入中文搜索词时按需懒加载 OpenCC 词典，首屏不打包 >1MB 简繁字典
  useEffect(() => {
    if (converters) return;
    if (/[\u3400-\u9fff]/.test(searchTerm)) {
      loadOpenCC()
        .then(setConverters)
        .catch((err) => console.warn('Failed to load OpenCC:', err));
    }
  }, [searchTerm, converters]);

  // 仅管理员/内容编辑才拉取待审核投稿数，避免普通游客首屏多余请求 game_submissions
  useEffect(() => {
    if (!isAdmin) {
      setPendingCount(0);
      return;
    }
    fetchPendingCount()
      .then((count) => setPendingCount(count))
      .catch(() => {});
  }, [isAdmin]);

  useEffect(() => {
    const initApp = async () => {
      try {
        // 0. 触发选路（首次立即返回 /api 不阻塞，后台静默探测直连）
        detectApiBase().catch(() => {});

        // 1. 拉取最新游戏档案；同时并行拉取统计数据，缩短首屏总耗时
        const statsPromise = fetchGameStats()
          .then(stats => setGameStats(stats))
          .catch(err => console.error('Failed to fetch game stats:', err));

        const weeklyPromise = fetchWeeklyGameStats()
          .then(({ stats, isWarmingUp }) => {
            setWeeklyGameStats(stats);
            setIsWeeklyRankingWarmingUp(isWarmingUp);
          })
          .catch(err => console.error('Failed to fetch weekly game stats:', err));

        const gamesData = await fetchAllGames();
        setGames(gamesData);
        hasGamesRef.current = gamesData.length > 0;
        saveCachedGames(gamesData);
        setInitError(null);
        setIsLoading(false);

        await Promise.allSettled([statsPromise, weeklyPromise]);
      } catch (error) {
        console.error('Failed to initialize app:', error);
        // 已有本地缓存数据时静默保留展示，不打断浏览
        if (!hasGamesRef.current) {
          setInitError('数据加载失败，请检查网络连接后重试');
        }
        setIsLoading(false);
      }
    };

    initApp();

    // Listen for auth state changes
    let activeSubscription: { unsubscribe: () => void } | null = null;
    let isCancelled = false;

    const setupAuth = async () => {
      // 1. 获取初始会话
      const { data: { session } } = await supabase.auth.getSession();
      if (isCancelled) return;
      const currentUser = session?.user ?? null;
      setUser(currentUser);

      if (currentUser) {
        // 同时拉取 Profile 信息
        const profileData = await fetchProfile(currentUser.id);
        if (!isCancelled && profileData) {
          setProfile(profileData);
          if (profileData.solved_game_ids) {
            setSolvedGameIds(new Set<string>(profileData.solved_game_ids));
          }
        }
      }

      // 2. 监听后续状态变化
      const { data: { subscription } } = supabase.auth.onAuthStateChange(async (_event, session) => {
        const updatedUser = session?.user ?? null;
        console.log('认证状态变更事件:', _event);
        setUser(updatedUser);

        if (updatedUser) {
          const profileData = await fetchProfile(updatedUser.id);
          if (profileData) {
            setProfile(profileData);
            if (profileData.solved_game_ids) {
              setSolvedGameIds(new Set<string>(profileData.solved_game_ids));
            }
          }
        } else {
          setSolvedGameIds(new Set<string>());
          setProfile(null);
        }

        if (_event === 'SIGNED_IN' || _event === 'USER_UPDATED') {
          setIsAuthModalOpen(false);
          setIsDashboardOpen(false);
        }
      });

      if (isCancelled) {
        subscription.unsubscribe();
      } else {
        activeSubscription = subscription;
      }
    };

    setupAuth();

    const handleScroll = () => {
      setShowScrollTop(window.scrollY > 300);
    };

    window.addEventListener('scroll', handleScroll, { passive: true });

    return () => {
      isCancelled = true;
      window.removeEventListener('scroll', handleScroll);
      activeSubscription?.unsubscribe();
    };
  }, [retryKey]);

  const handleRetryInit = () => {
    setInitError(null);
    setIsLoading(true);
    setRetryKey(k => k + 1);
  };

  // Scroll to top with passive listener support and optimization
  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleRandomPick = useCallback(() => {
    if (!games.length || isPickingRef.current) return;
    isPickingRef.current = true;
    setIsPicking(true);
    setTimeout(() => {
      const randomIndex = Math.floor(Math.random() * games.length);
      setRandomGame(games[randomIndex]);
      setIsPicking(false);
      isPickingRef.current = false;
    }, 600);
  }, [games]);

  // 本周最热：首周沿用累计浏览量；之后按近 7 天启动量。已确认失效的链接不参与。
  const popularGames = useMemo(() => {
    return games
      .filter(game => game.linkStatus !== 'broken')
      .sort((a, b) => {
        const weeklyLaunchesA = isWeeklyRankingWarmingUp ? gameStats[a.id] || 0 : weeklyGameStats[a.id] || 0;
        const weeklyLaunchesB = isWeeklyRankingWarmingUp ? gameStats[b.id] || 0 : weeklyGameStats[b.id] || 0;
        if (weeklyLaunchesB !== weeklyLaunchesA) return weeklyLaunchesB - weeklyLaunchesA;

        const viewsA = gameStats[a.id] || 0;
        const viewsB = gameStats[b.id] || 0;
        if (viewsB !== viewsA) return viewsB - viewsA;

        const dateDiff = new Date(b.releaseDate).getTime() - new Date(a.releaseDate).getTime();
        if (dateDiff !== 0) return dateDiff;
        return parseInt(b.id) - parseInt(a.id);
      })
      .slice(0, 6);
  }, [gameStats, games, isWeeklyRankingWarmingUp, weeklyGameStats]);

  // New games: sort by releaseDate desc, then id desc, take top 4
  const newGames = useMemo(() => {
    return [...games]
      .sort((a, b) => {
        const dateDiff = new Date(b.releaseDate).getTime() - new Date(a.releaseDate).getTime();
        if (dateDiff !== 0) return dateDiff;
        // If dates are the same, sort by ID in descending order (assuming larger ID is newer)
        return parseInt(b.id) - parseInt(a.id);
      })
      .slice(0, 6);
  }, [games]);

  // Performance optimized filter logic (supports title, author & description; lazy OpenCC for CJK)
  const searchableGames = useMemo(() => {
    return games.map(game => {
      const titleOrig = (game.title || '').toLowerCase();
      const authorOrig = (game.author?.text || '').toLowerCase();
      const descOrig = (game.description || '').toLowerCase();
      return {
        ...game,
        _searchStrings: {
          titleOrig,
          authorOrig,
          descOrig,
          titleS: converters ? converters.t2s(titleOrig) : titleOrig,
          titleT: converters ? converters.s2t(titleOrig) : titleOrig,
          authorS: converters ? converters.t2s(authorOrig) : authorOrig,
          authorT: converters ? converters.s2t(authorOrig) : authorOrig,
          descS: converters ? converters.t2s(descOrig) : descOrig,
          descT: converters ? converters.s2t(descOrig) : descOrig,
        }
      };
    });
  }, [games, converters]);

  // 当前已激活的筛选条件列表（用于筛选器角标与外显 Chip）
  const activeFilterChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; onClear: () => void }> = [];
    if (user && solvedFilter !== 'all') {
      chips.push({
        key: 'solved',
        label: solvedFilter === 'played' ? '进度: 已破案' : '进度: 未侦破',
        onClear: () => setSolvedFilter('all'),
      });
    }
    if (durationFilter !== 'all') {
      chips.push({
        key: 'duration',
        label: `时长: ${durationFilter}`,
        onClear: () => setDurationFilter('all'),
      });
    }
    if (tagsFilter.sound === true) {
      chips.push({
        key: 'sound',
        label: '标签: 有声音',
        onClear: () => setTagsFilter(prev => ({ ...prev, sound: null })),
      });
    }
    if (tagsFilter.jumpscare === true) {
      chips.push({
        key: 'jumpscare',
        label: '标签: 微恐',
        onClear: () => setTagsFilter(prev => ({ ...prev, jumpscare: null })),
      });
    }
    if (platformFilter.pc === true) {
      chips.push({
        key: 'pc',
        label: '平台: PC',
        onClear: () => setPlatformFilter(prev => ({ ...prev, pc: null })),
      });
    }
    if (platformFilter.pe === true) {
      chips.push({
        key: 'pe',
        label: '平台: 手机',
        onClear: () => setPlatformFilter(prev => ({ ...prev, pe: null })),
      });
    }
    if (sortBy === 'views') {
      chips.push({
        key: 'sort',
        label: '排序: 浏览量',
        onClear: () => setSortBy('releaseDate'),
      });
    }
    return chips;
  }, [user, solvedFilter, durationFilter, tagsFilter, platformFilter, sortBy]);

  const activeFilterCount = activeFilterChips.length;

  const resetAllFilters = useCallback(() => {
    setSolvedFilter('all');
    setDurationFilter('all');
    setTagsFilter({ sound: null, jumpscare: null });
    setPlatformFilter({ pc: null, pe: null });
    setSortBy('releaseDate');
  }, []);

  const resetSearchAndFilters = useCallback(() => {
    setSearchTerm('');
    resetAllFilters();
  }, [resetAllFilters]);

  // Helper to parse duration string to minutes
  const parseDurationMinutes = (durationStr: string): number => {
    if (!durationStr) return 0;
    
    // Normalize to handle "h", "小时", "min", "分钟"
    const str = durationStr.toLowerCase().replace(/\s+/g, '');
    
    // Extract numbers (could be ranges like "0.5-1")
    const matches = str.match(/(\d+(\.\d+)?)/g);
    if (!matches) return 0;
    
    // Take the average if it's a range, otherwise take the first number
    const nums = matches.map(Number);
    const val = nums.length > 1 ? (nums[0] + nums[1]) / 2 : nums[0];
    
    // Determine unit
    if (str.includes('h') || str.includes('小时')) {
      return val * 60;
    }
    return val; // Default to minutes
  };

  // Filter games based on search term, tags, duration and sorting
  const filteredGames = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    const simplifiedTerm = converters ? converters.t2s(term) : term;
    const traditionalTerm = converters ? converters.s2t(term) : term;

    let result = searchableGames.filter(game => {
      // 0. Played/Unplayed Filter
      if (solvedFilter === 'played' && !solvedGameIds.has(game.id)) return false;
      if (solvedFilter === 'unplayed' && solvedGameIds.has(game.id)) return false;

      // 1. Text Search (Title / Author / Description)
      const { titleS, titleT, authorS, authorT, descS, descT, titleOrig, authorOrig, descOrig } = game._searchStrings;
      const textMatch = !term ||
        titleOrig.includes(term) || titleS.includes(simplifiedTerm) || titleT.includes(traditionalTerm) ||
        authorOrig.includes(term) || authorS.includes(simplifiedTerm) || authorT.includes(traditionalTerm) ||
        descOrig.includes(term) || descS.includes(simplifiedTerm) || descT.includes(traditionalTerm);

      if (!textMatch) return false;

      // 2. Tag Filters
      if (tagsFilter.sound !== null && game.tags?.hasSound !== tagsFilter.sound) return false;
      if (tagsFilter.jumpscare !== null && game.tags?.hasJumpScare !== tagsFilter.jumpscare) return false;

      // 2.5 Platform Filters
      if (platformFilter.pc !== null && game.platform?.pc !== platformFilter.pc) return false;
      if (platformFilter.pe !== null && game.platform?.pe !== platformFilter.pe) return false;

      // 3. Duration Filter
      if (durationFilter !== 'all') {
        const mins = parseDurationMinutes(game.duration);
        if (durationFilter === '<1h' && mins >= 60) return false;
        if (durationFilter === '1h-3h' && (mins < 60 || mins > 180)) return false;
        if (durationFilter === '>3h' && mins <= 180) return false;
      }

      return true;
    });

    // 4. Sorting
    return result.sort((a, b) => {
      if (sortBy === 'releaseDate') {
        const dateA = new Date(a.releaseDate).getTime();
        const dateB = new Date(b.releaseDate).getTime();
        if (dateB !== dateA) return dateB - dateA;
        return parseInt(b.id) - parseInt(a.id);
      } else {
        const viewsA = gameStats[a.id] || 0;
        const viewsB = gameStats[b.id] || 0;
        if (viewsB !== viewsA) return viewsB - viewsA;
        return new Date(b.releaseDate).getTime() - new Date(a.releaseDate).getTime();
      }
    });
  }, [searchTerm, searchableGames, converters, tagsFilter, platformFilter, durationFilter, sortBy, gameStats, solvedFilter, solvedGameIds]);

  const handleGameAdded = () => {
    fetchAllGames().then(data => {
      setGames(data);
      hasGamesRef.current = data.length > 0;
      saveCachedGames(data);
    });
    if (isAdmin) {
      fetchPendingCount().then(count => setPendingCount(count)).catch(() => {});
    }
    setGameToEdit(null);
  };

  const handleEditGame = useCallback((game: GameData) => {
    setGameToEdit(game);
    setIsAdminCMSOpen(true);
  }, []);

  const handleToggleSolved = async (gameId: string, isSolving: boolean) => {
    if (!user || !profile) return;

    const currentSolved: string[] = [...solvedGameIds];
    const newSolvedIds = isSolving
      ? [...currentSolved, gameId]
      : currentSolved.filter(id => id !== gameId);

    try {
      await updateSolvedGames(user.id, newSolvedIds);

      // 同步本地状态
      setSolvedGameIds(new Set<string>(newSolvedIds));
      setProfile({ ...profile, solved_game_ids: newSolvedIds });
    } catch (error) {
      console.error('Failed to sync progress:', error);
      alert('同步进度失败，请重试');
      throw error;
    }
  };

  const handleProfileUpdate = (updatedProfile: any) => {
    setProfile(updatedProfile);
    if (updatedProfile.solved_game_ids) {
      setSolvedGameIds(new Set<string>(updatedProfile.solved_game_ids));
    }
  };

  // --- 提前返回区：所有 hooks 已定义完毕，以下是纯 JSX 分支 ---

  if (showIntelWall) {
    return (
      <React.Suspense fallback={
        <div className="min-h-screen bg-neutral-900 flex items-center justify-center">
          <Loader2 className="w-12 h-12 animate-spin text-yellow-500" />
        </div>
      }>
        <IntelligenceWall
          onBack={() => setShowIntelWall(false)}
          currentUser={user}
          userProfile={profile}
          isAdmin={isAdmin}
          isSuperAdmin={isSuperAdmin}
        />
      </React.Suspense>
    );
  }

  // 加载失败状态：错误提示 + 重试按钮
  // 注意：若 initError 触发时用户已登录（setupAuth 成功），说明只是网络波动导致数据没拉下来，
  // 用户并未掉线 → 给更友好的提示，别让用户以为自己被踢下线了。
  if (initError) {
    const stillLoggedIn = !!user;
    return (
      <div className="min-h-screen bg-archive-dark flex flex-col items-center justify-center gap-6 p-4">
        <div className={`w-16 h-16 rounded-full flex items-center justify-center ${
          stillLoggedIn ? 'bg-yellow-500/10 border border-yellow-500/20' : 'bg-red-500/10 border border-red-500/20'
        }`}>
          <AlertTriangle size={32} className={stillLoggedIn ? 'text-yellow-400' : 'text-red-400'} />
        </div>
        <p className={`text-sm text-center max-w-xs ${stillLoggedIn ? 'text-yellow-300/80' : 'text-red-300/80'}`}>
          {initError}
        </p>
        {stillLoggedIn && (
          <p className="text-xs text-gray-500 text-center max-w-xs">
            您的登录状态没有丢失，只是数据加载暂时失败。点击重试即可。
          </p>
        )}
        <button
          onClick={handleRetryInit}
          className="px-6 py-2.5 bg-purple-600/20 border border-purple-500/30 text-purple-300 rounded-xl text-sm font-bold hover:bg-purple-600/30 transition-all flex items-center gap-2"
        >
          <RefreshCw size={14} /> 重新连接
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-archive-dark selection:bg-purple-500/30 selection:text-white pb-20">

      {/* Picking Loader Overlay */}
      {isPicking && (
        <div className="fixed inset-0 z-[110] flex flex-col items-center justify-center bg-black/80 backdrop-blur-xl animate-in fade-in duration-500">
          {/* 核心发光圈 */}
          <div className="relative">
            {/* 这是一个背后的光晕层，跟随 PuffLoader 扩散 */}
            <div className="absolute inset-0 bg-purple-500/20 blur-[60px] rounded-full animate-pulse" />
            
            <PuffLoader 
              color="#a855f7" 
              loading={isPicking} 
              size={140} 
              speedMultiplier={1.2}
              // 直接在 cssOverride 里注入滤镜
              cssOverride={{
                filter: 'drop-shadow(0 0 20px rgba(168, 85, 247, 0.7))'
              }}
            />
          </div>

          <p className="mt-8 text-purple-300 font-bold tracking-[0.2em] animate-pulse text-xl drop-shadow-[0_0_12px_rgba(168,85,247,1)]">
            正在随机检索档案...
          </p>
          
          {/* 装饰线条：增加科技感 */}
          <div className="absolute bottom-10 left-0 w-full h-[1px] bg-gradient-to-r from-transparent via-purple-500/50 to-transparent" />
        </div>
      )}

      {/* Top Navigation / Branding */}
      <nav className="border-b border-white/5 bg-archive-dark/80 backdrop-blur-md sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-auto py-3 sm:h-16 flex flex-col sm:flex-row items-center justify-between gap-4 sm:gap-0">
          <div className="flex items-center justify-between w-full sm:w-auto">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 bg-gradient-to-br from-purple-600 to-blue-600 rounded flex items-center justify-center font-bold text-white shadow-lg shadow-purple-500/20">
                S
              </div>
              <span className="font-bold text-gray-200 tracking-wider text-sm hidden sm:block">S.E.A. DATABASE</span>
              <span className="font-bold text-gray-200 tracking-wider text-xs block sm:hidden">S.E.A. DB</span>
            </div>

            <div className="sm:hidden flex items-center gap-2">
              {user ? (
                <button
                  onClick={() => setIsDashboardOpen(true)}
                  className="p-1.5 bg-white/5 border border-white/10 rounded-full text-purple-400"
                >
                  <CircleUserRound size={18} />
                </button>
              ) : (
                <button
                  onClick={() => setIsAuthModalOpen(true)}
                  className="p-1.5 bg-white/5 border border-white/10 rounded-full text-purple-400"
                  title="登录"
                >
                  <LogIn size={18} />
                </button>
              )}
              <button
                onClick={handleRandomPick}
                disabled={isPicking}
                className="flex items-center gap-1.5 bg-gradient-to-r from-purple-600 to-blue-600 text-white px-3 py-1.5 rounded-full text-xs font-bold transition-all shadow-lg active:scale-95 disabled:opacity-50"
              >
                <Dices size={14} className={isPicking ? 'animate-spin' : ''} />
                <span>{isPicking ? '抽取中' : '随机'}</span>
              </button>
            </div>
          </div>
          
          <div className="relative w-full sm:w-auto">
             <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" size={16} />
             <input
                type="text"
                placeholder="检索 (名称/作者/简介)..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchTerm.trim()) {
                    resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }
                }}
                className="bg-white/5 border border-white/10 rounded-full py-2 pl-10 pr-9 text-sm text-white focus:outline-none focus:border-purple-500/50 focus:bg-white/10 transition-all w-full sm:w-64"
             />
             {searchTerm && (
               <button
                 type="button"
                 onClick={() => setSearchTerm('')}
                 aria-label="清空搜索"
                 className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-gray-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
               >
                 <X size={14} />
               </button>
             )}
          </div>

          <div className="hidden sm:block flex items-center gap-3">
            <div className="flex items-center gap-3">
              {user ? (
                <div className="flex items-center gap-3">
                  <div
                    className="flex flex-col items-end cursor-pointer group/profile"
                    onClick={() => setIsDashboardOpen(true)}
                  >
                    <span className="text-xs font-bold text-white tracking-wider group-hover/profile:text-purple-400 transition-colors">
                      {profile?.username || user.user_metadata?.username || '研究员'}
                    </span>
                    <div className="flex items-center gap-1">
                      <CircleUserRound size={10} className="text-purple-500" />
                      <span className="text-[10px] text-gray-500 uppercase tracking-tighter">
                        用户中心
                      </span>
                    </div>
                  </div>
                  <button
                    onClick={() => supabase.auth.signOut()}
                    className="p-2 bg-white/5 border border-white/10 rounded-full text-gray-400 hover:text-white hover:bg-white/10 transition-all"
                    title="注销登录"
                  >
                    <LogOut size={18} />
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setIsAuthModalOpen(true)}
                  className="flex items-center gap-2 bg-white/5 border border-white/10 hover:bg-white/10 text-white px-4 py-1.5 rounded-full text-sm font-bold transition-all"
                >
                  <LogIn size={18} className="text-purple-400" />
                  <span>登录</span>
                </button>
              )}
              
              <div className="relative group">
                {/* Guide Tooltip */}
                <div className="absolute -bottom-10 right-0 whitespace-nowrap bg-gradient-to-r from-purple-600 to-blue-600 text-white text-[10px] px-2 py-1 rounded-md opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none shadow-lg z-50">
                  不知道玩哪个？试试随机按钮
                  <div className="absolute -top-1 right-8 w-2 h-2 bg-purple-600 rotate-45" />
                </div>
                
                <button
                  onClick={handleRandomPick}
                  disabled={isPicking}
                  className="flex items-center gap-2 bg-gradient-to-r from-purple-600 to-blue-600 hover:from-purple-500 hover:to-blue-500 text-white px-4 py-1.5 rounded-full text-sm font-bold transition-all shadow-lg shadow-purple-500/20 active:scale-95 disabled:opacity-50"
                >
                  <Dices size={18} className={isPicking ? 'animate-spin' : ''} />
                  <span>{isPicking ? '正在抽取...' : '随机抽取'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </nav>

      <React.Suspense fallback={null}>
        {isAuthModalOpen && (
          <AuthModal
            isOpen={isAuthModalOpen}
            onClose={() => setIsAuthModalOpen(false)}
          />
        )}

        {isDashboardOpen && (
          <UserDashboard
            isOpen={isDashboardOpen}
            onClose={() => setIsDashboardOpen(false)}
            user={user}
            profile={profile}
            onProfileUpdate={handleProfileUpdate}
            solvedGameIds={solvedGameIds}
            games={games}
            isAdmin={isAdmin}
            isSuperAdmin={isSuperAdmin}
            pendingCount={pendingCount}
            onOpenSubmit={() => { setEditingSubmission(null); setIsSubmitModalOpen(true); }}
            onEditSubmission={(sub) => { setEditingSubmission(sub); setIsSubmitModalOpen(true); }}
            onOpenCMS={() => setIsAdminCMSOpen(true)}
            onRandomPick={handleRandomPick}
          />
        )}

        {isSubmitModalOpen && (
          <SubmitGameModal
            isOpen={isSubmitModalOpen}
            onClose={() => { setIsSubmitModalOpen(false); setEditingSubmission(null); }}
            userId={user?.id}
            isSuperAdmin={isSuperAdmin}
            onSubmitted={handleGameAdded}
            editSubmission={editingSubmission}
          />
        )}

        {isAdminCMSOpen && (
          <AdminCMS
            isOpen={isAdminCMSOpen}
            onClose={() => {
              setIsAdminCMSOpen(false);
              setGameToEdit(null);
            }}
            onGameAdded={handleGameAdded}
            gameToEdit={gameToEdit}
            isSuperAdmin={isSuperAdmin}
          />
        )}
      </React.Suspense>

      {/* Hero Header */}
      <Header />

      {/* Main Content Tabs */}
      {!searchTerm && (
        <div className="max-w-7xl mx-auto px-4 md:px-6 mb-8 relative z-10">
          <div className="flex items-center justify-between border-b border-white/5 pb-0.5">
            <div className="flex gap-4 sm:gap-8 overflow-x-auto no-scrollbar">
              {[
                { id: 'all', label: '全部档案库', icon: <Database size={18} /> },
                { id: 'popular', label: '热门排行', icon: <Flame size={18} /> },
                 { id: 'new', label: '最新收录', icon: <Sparkles size={18} /> },
               ].map((tab) => {
                 return (
                   <button
                     key={tab.id}
                     onClick={() => setActiveTab(tab.id as any)}
                     className={`flex items-center gap-2 pb-3 px-1 transition-all relative whitespace-nowrap ${
                       activeTab === tab.id 
                       ? 'text-purple-400 font-bold' 
                       : 'text-gray-500 hover:text-gray-300'
                     }`}
                   >
                     {tab.icon}
                     <span className="text-sm sm:text-base tracking-wide">{tab.label}</span>
                     {activeTab === tab.id && (
                       <div className="absolute bottom-0 left-0 w-full h-[3px] bg-gradient-to-r from-purple-600 to-blue-600 rounded-t-full shadow-[0_0_10px_rgba(168,85,247,0.5)]" />
                     )}
                   </button>
                 );
               })}
            </div>

            {/* Total Count Badge (Only on desktop) */}
            <div className="hidden sm:flex items-center gap-2 bg-white/5 border border-white/10 px-3 py-1 rounded-full mb-3">
              <div className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />
              <span className="text-[10px] text-gray-400 font-medium uppercase tracking-widest">
                Database: {games.length} Entries
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Main Grid Content */}
      <main className="max-w-7xl mx-auto px-4 md:px-6">
        
        {!searchTerm && (
          <div className="animate-in fade-in slide-in-from-bottom-2 duration-500">
            {/* Popular Games View */}
            {activeTab === 'popular' && (
              <section className="mb-10 sm:mb-12">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4 sm:mb-6 border-b border-white/10 pb-2">
                  <div className="flex items-center gap-2">
                    <Flame className="text-orange-500" size={20} />
                    <h2 className="text-xl sm:text-2xl font-bold text-white tracking-wide">本周最热</h2>
                  </div>
                  <span className="text-[11px] sm:text-xs text-gray-400">
                    {isWeeklyRankingWarmingUp ? '按累计热度过渡展示（周榜数据积累中）' : '按近 7 天真实启动量实时排序'}
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
                  {popularGames.map((game, index) => (
                    <GameCard 
                      key={game.id} 
                      game={game} 
                      views={gameStats[game.id] || 0}
                      weeklyLaunches={!isWeeklyRankingWarmingUp ? (weeklyGameStats[game.id] || 0) : undefined}
                      onPlay={handleGamePlay} 
                      priority={index < 3}
                      isAdmin={isAdmin}
                      onEdit={handleEditGame}
                      onToggleSolved={handleToggleSolved}
                      userId={user?.id}
                      isSolved={solvedGameIds.has(game.id)}
                    />
                  ))}
                </div>
              </section>
            )}

            {/* New Games View */}
            {activeTab === 'new' && (
              <section className="mb-10 sm:mb-12">
                <div className="flex items-center gap-2 mb-4 sm:mb-6 border-b border-white/10 pb-2">
                  <Sparkles className="text-yellow-400" size={20} />
                  <h2 className="text-xl sm:text-2xl font-bold text-white tracking-wide">近期新增</h2>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
                  {newGames.map((game, index) => (
                    <GameCard 
                      key={game.id} 
                      game={game} 
                      showNewTag={true}
                      views={gameStats[game.id] || 0}
                      onPlay={handleGamePlay} 
                      priority={index < 2}
                      isAdmin={isAdmin}
                      onEdit={handleEditGame}
                      onToggleSolved={handleToggleSolved}
                      userId={user?.id}
                      isSolved={solvedGameIds.has(game.id)}
                    />
                  ))}
                </div>
              </section>
            )}

            {/* All Games View (Full Database with Filters) */}
            {activeTab === 'all' && (
              <>
                <div className="flex flex-col gap-4 mb-6">
                  <div className="flex items-center justify-between relative min-h-[44px]">
                    <h2 className="text-lg sm:text-xl font-bold text-gray-400 pl-2 border-l-4 border-purple-500 shrink-0 uppercase tracking-wider">档案记录</h2>
                    
                    <div className="flex items-center gap-3">
                      {/* Expandable Filter & Sort Bar - Desktop */}
                      <div
                        className={`hidden lg:block transition-all duration-400 ease-in-out overflow-hidden ${
                          isFilterOpen
                          ? 'max-h-32 opacity-100'
                          : 'max-h-0 opacity-0 pointer-events-none'
                        }`}
                      >
                        <div className="flex items-center gap-4 bg-white/5 border border-white/10 rounded-2xl p-4 backdrop-blur-sm whitespace-nowrap">
                          {/* 进度筛选 (仅登录可见) - Desktop */}
                          {user && (
                            <div className="flex items-center gap-2 border-r border-white/10 pr-4 mr-1">
                              <span className="text-gray-500 text-xs font-medium flex items-center gap-1">
                                <Activity size={14} /> 进度:
                              </span>
                              <div className="flex bg-black/20 rounded-lg p-1">
                                {[
                                  { id: 'all', label: '全部', icon: Database },
                                  { id: 'played', label: '已破案', icon: CheckCircle2 },
                                  { id: 'unplayed', label: '未侦破', icon: Circle }
                                ].map((opt) => (
                                  <button
                                    key={opt.id}
                                    onClick={() => setSolvedFilter(opt.id as any)}
                                    className={`px-3 py-1 rounded-md text-[11px] font-bold transition-all flex items-center gap-1.5 ${
                                      solvedFilter === opt.id
                                        ? 'bg-purple-600 text-white shadow-lg shadow-purple-900/20'
                                        : 'text-gray-400 hover:text-gray-200 hover:bg-white/5'
                                    }`}
                                  >
                                    <opt.icon size={12} />
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          <div className="flex flex-col gap-2">
                            {/* 第一行：时长 + 排序 */}
                            <div className="flex items-center gap-3 flex-wrap">
                              <div className="flex items-center gap-2">
                                <span className="text-gray-500 text-xs font-medium flex items-center gap-1">
                                  <Clock size={14} /> 时长:
                                </span>
                                <div className="flex bg-black/20 rounded-lg p-1">
                                  {[
                                    { label: '全部', value: 'all' },
                                    { label: '<1h', value: '<1h' },
                                    { label: '1-3h', value: '1h-3h' },
                                    { label: '>3h', value: '>3h' }
                                  ].map((item) => (
                                    <button
                                      key={item.value}
                                      onClick={() => setDurationFilter(item.value as DurationFilter)}
                                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all ${
                                        durationFilter === item.value
                                        ? 'bg-purple-600 text-white shadow-lg shadow-purple-900/20'
                                        : 'text-gray-400 hover:text-gray-200 hover:bg-white/5'
                                      }`}
                                    >
                                      {item.label}
                                    </button>
                                  ))}
                                </div>
                              </div>

                              <div className="h-4 w-px bg-white/10" />
                              <div className="flex items-center gap-2">
                                <span className="text-gray-500 text-xs font-medium flex items-center gap-1">
                                  <ArrowUpDown size={14} /> 排序:
                                </span>
                                <div className="flex bg-black/20 rounded-lg p-1">
                                  {[
                                    { label: '最新发布', value: 'releaseDate' },
                                    { label: '浏览量', value: 'views' }
                                  ].map((item) => (
                                    <button
                                      key={item.value}
                                      onClick={() => setSortBy(item.value as SortOption)}
                                      className={`px-4 py-1 rounded-md text-[11px] font-bold transition-all ${
                                        sortBy === item.value
                                        ? 'bg-purple-600 text-white shadow-lg shadow-purple-900/20'
                                        : 'text-gray-400 hover:text-gray-200 hover:bg-white/5'
                                      }`}
                                    >
                                      {item.label}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            </div>

                            {/* 第二行：标签 + 平台 */}
                            <div className="flex items-center gap-3 flex-wrap">
                              <div className="flex items-center gap-2">
                                <span className="text-gray-500 text-xs font-medium flex items-center gap-1">
                                  <Filter size={14} /> 标签:
                                </span>
                                <div className="flex gap-2">
                                  <button
                                    onClick={() => setTagsFilter(prev => ({ ...prev, sound: prev.sound === true ? null : true }))}
                                    className={`px-3 py-1 rounded-lg border text-[11px] font-bold transition-all ${
                                      tagsFilter.sound === true
                                      ? 'bg-cyan-500/10 border-cyan-500/50 text-cyan-400'
                                      : 'bg-black/20 border-white/10 text-gray-400 hover:border-white/20'
                                    }`}
                                  >
                                    有声音
                                  </button>
                                  <button
                                    onClick={() => setTagsFilter(prev => ({ ...prev, jumpscare: prev.jumpscare === true ? null : true }))}
                                    className={`px-3 py-1 rounded-lg border text-[11px] font-bold transition-all ${
                                      tagsFilter.jumpscare === true
                                      ? 'bg-red-500/10 border-red-500/50 text-red-400'
                                      : 'bg-black/20 border-white/10 text-gray-400 hover:border-white/20'
                                    }`}
                                  >
                                    微恐
                                  </button>
                                </div>
                              </div>

                              <div className="h-4 w-px bg-white/10" />
                              <div className="flex items-center gap-2">
                                <span className="text-gray-500 text-xs font-medium">平台:</span>
                                <div className="flex gap-2">
                                  <button
                                    onClick={() => setPlatformFilter(prev => ({ ...prev, pc: prev.pc === true ? null : true }))}
                                    className={`px-3 py-1 rounded-lg border text-[11px] font-bold transition-all ${
                                      platformFilter.pc === true
                                      ? 'bg-purple-500/10 border-purple-500/50 text-purple-400'
                                      : 'bg-black/20 border-white/10 text-gray-400 hover:border-white/20'
                                    }`}
                                  >
                                    💻 PC
                                  </button>
                                  <button
                                    onClick={() => setPlatformFilter(prev => ({ ...prev, pe: prev.pe === true ? null : true }))}
                                    className={`px-3 py-1 rounded-lg border text-[11px] font-bold transition-all ${
                                      platformFilter.pe === true
                                      ? 'bg-blue-500/10 border-blue-500/50 text-blue-400'
                                      : 'bg-black/20 border-white/10 text-gray-400 hover:border-white/20'
                                    }`}
                                  >
                                    📱 手机
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Toggle Button */}
                      <button
                        onClick={() => setIsFilterOpen(!isFilterOpen)}
                        className={`flex items-center gap-2 px-4 py-2 rounded-xl transition-all duration-300 border shadow-lg cursor-pointer ${
                          isFilterOpen || activeFilterCount > 0
                          ? 'bg-purple-600 border-purple-500 text-white shadow-purple-500/40 scale-105' 
                          : 'bg-white/5 border-white/10 text-gray-400 hover:bg-white/10 hover:border-white/20 hover:scale-105'
                        }`}
                      >
                        <Sliders size={18} />
                        <span className="font-bold text-sm tracking-wide">筛选器</span>
                        {activeFilterCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-white/20 text-[10px] font-bold leading-none text-white">
                            {activeFilterCount}
                          </span>
                        )}
                        <ChevronDown size={16} className={`transition-transform duration-500 ${isFilterOpen ? 'rotate-180' : ''}`} />
                      </button>
                    </div>
                  </div>

                  {/* Mobile Filter Bar - Original Style */}
                  <div 
                    className={`lg:hidden overflow-hidden transition-all duration-500 ease-in-out ${
                      isFilterOpen 
                      ? 'max-h-[500px] opacity-100 mt-2' 
                      : 'max-h-0 opacity-0 mt-0 pointer-events-none'
                    }`}
                  >
                    <div className="flex flex-col gap-4 bg-white/5 border border-white/10 rounded-2xl p-4 backdrop-blur-sm">
                      {/* 进度筛选 (仅登录可见) */}
                      {user && (
                        <div className="grid grid-cols-3 gap-2 border-b border-white/5 pb-4">
                          {[
                            { id: 'all', label: '全部状态', icon: Database },
                            { id: 'played', label: '已破案', icon: CheckCircle2 },
                            { id: 'unplayed', label: '未侦破', icon: Circle }
                          ].map((opt) => (
                            <button
                              key={opt.id}
                              onClick={() => setSolvedFilter(opt.id as any)}
                              className={`flex items-center justify-center gap-2 py-2 rounded-lg text-[10px] font-bold transition-all border ${
                                solvedFilter === opt.id
                                  ? 'bg-purple-500/20 border-purple-500 text-purple-300'
                                  : 'bg-white/5 border-white/5 text-gray-500 hover:text-gray-300'
                              }`}
                            >
                              <opt.icon size={12} />
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-3">
                        <div className="flex items-center gap-2">
                          <span className="text-gray-500 text-xs font-medium flex items-center gap-1">
                            <Clock size={14} /> 时长:
                          </span>
                          <div className="flex bg-black/20 rounded-lg p-1">
                            {['all', '<1h', '1h-3h', '>3h'].map((v) => (
                              <button
                                key={v}
                                onClick={() => setDurationFilter(v as DurationFilter)}
                                className={`px-2 py-1 rounded-md text-[11px] font-bold transition-all ${
                                  durationFilter === v ? 'bg-purple-600 text-white' : 'text-gray-400'
                                }`}
                              >
                                {v === 'all' ? '全部' : v}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="h-4 w-px bg-white/10 mx-1 hidden sm:block" />
                        <div className="flex items-center gap-2">
                          <span className="text-gray-500 text-xs font-medium flex items-center gap-1">
                            <Filter size={14} /> 标签:
                          </span>
                          <div className="flex gap-2">
                            <button
                              onClick={() => setTagsFilter(prev => ({ ...prev, sound: prev.sound === true ? null : true }))}
                              className={`px-3 py-1 rounded-lg border text-[11px] font-bold transition-all ${
                                tagsFilter.sound === true ? 'bg-cyan-500/10 border-cyan-500/50 text-cyan-400' : 'bg-black/20 border-white/10 text-gray-400'
                              }`}
                            >
                              有声音
                            </button>
                            <button
                              onClick={() => setTagsFilter(prev => ({ ...prev, jumpscare: prev.jumpscare === true ? null : true }))}
                              className={`px-3 py-1 rounded-lg border text-[11px] font-bold transition-all ${
                                tagsFilter.jumpscare === true ? 'bg-red-500/10 border-red-500/50 text-red-400' : 'bg-black/20 border-white/10 text-gray-400'
                              }`}
                            >
                              微恐
                            </button>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 mt-2">
                          <span className="text-gray-500 text-xs font-medium">平台:</span>
                          <div className="flex gap-2">
                            <button
                              onClick={() => setPlatformFilter(prev => ({ ...prev, pc: prev.pc === true ? null : true }))}
                              className={`px-3 py-1 rounded-lg border text-[11px] font-bold transition-all ${
                                platformFilter.pc === true
                                ? 'bg-purple-500/10 border-purple-500/50 text-purple-400'
                                : 'bg-black/20 border-white/10 text-gray-400'
                              }`}
                            >
                              💻 PC
                            </button>
                            <button
                              onClick={() => setPlatformFilter(prev => ({ ...prev, pe: prev.pe === true ? null : true }))}
                              className={`px-3 py-1 rounded-lg border text-[11px] font-bold transition-all ${
                                platformFilter.pe === true
                                ? 'bg-blue-500/10 border-blue-500/50 text-blue-400'
                                : 'bg-black/20 border-white/10 text-gray-400'
                              }`}
                            >
                              📱 手机
                            </button>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 w-full border-t border-white/5 pt-4">
                        <span className="text-gray-500 text-xs font-medium flex items-center gap-1">
                          <ArrowUpDown size={14} /> 排序:
                        </span>
                        <div className="flex bg-black/20 rounded-lg p-1 w-full">
                          {[
                            { label: '最新发布', value: 'releaseDate' },
                            { label: '浏览量', value: 'views' }
                          ].map((item) => (
                            <button
                              key={item.value}
                              onClick={() => setSortBy(item.value as SortOption)}
                              className={`flex-1 px-4 py-1 rounded-md text-[11px] font-bold transition-all ${
                                sortBy === item.value ? 'bg-purple-600 text-white' : 'text-gray-400'
                              }`}
                            >
                              {item.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* Results Counter & Active Filter Chips */}
        {(searchTerm || activeTab === 'all') && (
          <div
            ref={resultsRef}
            className="mb-6 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-gray-500 scroll-mt-20 animate-in fade-in duration-500"
          >
            <div className="flex items-center gap-2">
              <div className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />
              <span>{isLoading ? '正在接入档案库...' : `已检索到 ${filteredGames.length} 份特殊档案`}</span>
            </div>

            {activeFilterChips.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {activeFilterChips.map((chip) => (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={chip.onClear}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-purple-500/15 border border-purple-500/30 text-[11px] text-purple-200 hover:bg-purple-500/25 transition-colors cursor-pointer"
                  >
                    <span>{chip.label}</span>
                    <X size={11} />
                  </button>
                ))}
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="text-[11px] text-gray-400 hover:text-white underline px-1.5 py-1 cursor-pointer"
                >
                  重置筛选
                </button>
              </div>
            )}
          </div>
        )}

      {/* Grid Layout - Skeleton on first visit, Virtualized for performance */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="min-h-[340px] rounded-xl bg-[#11111a] border border-white/10 p-6 flex flex-col justify-between animate-pulse"
            >
              <div className="space-y-4">
                <div className="flex justify-end gap-2">
                  <div className="h-5 w-14 rounded bg-white/10" />
                  <div className="h-5 w-14 rounded bg-white/10" />
                  <div className="h-5 w-12 rounded bg-white/10" />
                </div>
                <div className="h-7 w-2/3 rounded bg-white/10" />
                <div className="space-y-2">
                  <div className="h-3.5 w-full rounded bg-white/5" />
                  <div className="h-3.5 w-5/6 rounded bg-white/5" />
                  <div className="h-3.5 w-2/3 rounded bg-white/5" />
                </div>
              </div>
              <div className="space-y-4 pt-6 border-t border-white/5">
                <div className="grid grid-cols-2 gap-3">
                  <div className="h-3.5 w-24 rounded bg-white/5" />
                  <div className="h-3.5 w-20 rounded bg-white/5" />
                </div>
                <div className="h-5 w-28 rounded bg-white/10" />
              </div>
            </div>
          ))}
        </div>
      ) : filteredGames.length > 0 ? (
        (searchTerm || activeTab === 'all') && (
          <VirtuosoGrid
            useWindowScroll
            data={filteredGames}
            overscan={400} // Pre-render more items for smoother scrolling
            listClassName="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6"
            itemClassName="w-full"
            itemContent={(index, game) => {
              return (
                <div className="p-2 sm:p-3">
                  <GameCard 
                    game={game} 
                    showNewTag={false}
                    views={gameStats[game.id] || 0}
                    onPlay={handleGamePlay}
                    priority={index < 4}
                    isSolved={solvedGameIds.has(game.id)}
                    userId={user?.id}
                    isAdmin={isAdmin}
                    onEdit={handleEditGame}
                    onToggleSolved={handleToggleSolved}
                  />
                </div>
              );
            }}
          />
        )
        ) : (
          (searchTerm || activeTab === 'all') && (
            <div className="text-center py-16 sm:py-20 border border-dashed border-white/10 rounded-xl px-4">
              <p className="text-gray-500 text-base sm:text-lg">未找到匹配的档案记录...</p>
              <button 
                onClick={resetSearchAndFilters}
                className="mt-4 text-purple-400 hover:text-purple-300 text-sm underline cursor-pointer"
              >
                清除检索与筛选条件
              </button>
            </div>
          )
        )}
      </main>

      {/* Footer */}
      <footer className="mt-20 sm:mt-24 border-t border-white/5 py-10 sm:py-12 text-center text-gray-600 text-[10px] sm:text-sm px-4">
        <p>&copy; {new Date().getFullYear()} 特殊事件研究组 | 仅供内部流传</p>
        <p className="mt-2">所有档案归其原作者所有</p>
      </footer>

      {/* Scroll to Top Button */}
      <button
        onClick={scrollToTop}
        className={`fixed bottom-6 right-6 p-3 bg-purple-600 text-white rounded-full shadow-lg transition-all duration-300 z-40 hover:bg-purple-500 hover:shadow-purple-500/30 ${
          showScrollTop ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-10 pointer-events-none'
        }`}
        aria-label="Back to top"
      >
        <ArrowUp size={20} />
      </button>

      {/* Floating Entry for Intelligence Wall */}
      <FloatingEntry onClick={() => setShowIntelWall(true)} />

      {/* Random Pick Modal */}
      {randomGame && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6 backdrop-blur-xl bg-black/60 animate-in fade-in duration-300">
          <div className="relative w-full max-w-lg bg-[#0f0f13] border border-white/20 rounded-2xl sm:rounded-3xl overflow-hidden shadow-2xl shadow-purple-500/20 animate-in zoom-in-95 duration-300">
            <button 
              onClick={() => setRandomGame(null)}
              className="absolute top-3 right-3 sm:top-4 sm:right-4 z-50 p-1.5 sm:p-2 rounded-full bg-black/50 text-white/70 hover:text-white hover:bg-black/80 transition-all"
            >
              <X size={18} sm:size={20} />
            </button>

            <div className="p-0.5 sm:p-1">
              <GameCard 
                game={randomGame} 
                views={gameStats[randomGame.id] || 0}
                onPlay={(id) => {
                  handleGamePlay(id);
                  setRandomGame(null);
                }} 
                isAdmin={isAdmin}
                onEdit={handleEditGame}
                onToggleSolved={handleToggleSolved}
                userId={user?.id}
                isSolved={solvedGameIds.has(randomGame.id)}
              />
            </div>

            <div className="p-4 sm:p-6 bg-gradient-to-b from-transparent to-black/80">
              <div className="flex flex-col gap-3 sm:gap-4">
                <div className="text-center">
                  <h3 className="text-lg sm:text-xl font-bold text-white mb-0.5 sm:mb-1">今日推荐研究档案</h3>
                  <p className="text-gray-400 text-[10px] sm:text-sm px-4">如果不满意，可以再次尝试随机抽取</p>
                </div>
                
                <div className="flex gap-2 sm:gap-3">
                  <button
                    onClick={handleRandomPick}
                    disabled={isPicking}
                    className="flex-1 flex items-center justify-center gap-1.5 sm:gap-2 bg-white/10 hover:bg-white/20 text-white py-2.5 sm:py-3 rounded-xl text-sm sm:text-base font-bold transition-all border border-white/10 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Dices size={16} sm:size={18} />
                    <span>重抽</span>
                  </button>
                  
                  <a
                    href={randomGame.url}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => {
                      handleGamePlay(randomGame.id);
                      setRandomGame(null);
                    }}
                    className="flex-[1.5] flex items-center justify-center gap-1.5 sm:gap-2 bg-gradient-to-r from-purple-600 to-blue-600 hover:from-purple-500 hover:to-blue-500 text-white py-2.5 sm:py-3 rounded-xl text-sm sm:text-base font-bold transition-all shadow-lg shadow-purple-500/20"
                  >
                    <span>立即启动</span>
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
