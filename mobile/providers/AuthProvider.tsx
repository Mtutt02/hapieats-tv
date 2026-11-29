import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase, backupRefreshToken } from '@/lib/supabase'
import { configurePurchases } from '@/lib/purchases'
import { registerForPush } from '@/lib/notifications'
import type { Profile } from '@/lib/types'

interface AuthState {
  session: Session | null
  profile: Profile | null
  loading: boolean
  refreshProfile: () => Promise<void>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthState>({
  session: null,
  profile: null,
  loading: true,
  refreshProfile: async () => {},
  signOut: async () => {},
})

export const useAuth = () => useContext(AuthContext)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)

  const loadProfile = async (userId: string) => {
    const { data } = await supabase
      .from('profiles')
      .select('id, username, display_name, bio, avatar_url, is_creator')
      .eq('id', userId)
      .single()
    // SEC-040: own Pro flag via get_my_billing() (SECURITY DEFINER, scoped to auth.uid() in the database).
    const { data: billing } = await supabase.rpc('get_my_billing')
    const platform_subscription_status: string | null =
      (Array.isArray(billing) ? billing[0]?.platform_subscription_status : null) ?? null
    setProfile(data ? ({ ...data, platform_subscription_status } as Profile) : null)
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session)
      if (session) loadProfile(session.user.id)
      setLoading(false)
    })

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session)
      backupRefreshToken(session?.refresh_token ?? null)
      if (session) {
        loadProfile(session.user.id)
        configurePurchases(session.user.id)
        registerForPush(session.user.id)
      } else {
        setProfile(null)
      }
    })
    return () => subscription.unsubscribe()
  }, [])

  return (
    <AuthContext.Provider
      value={{
        session,
        profile,
        loading,
        refreshProfile: async () => {
          if (session) await loadProfile(session.user.id)
        },
        signOut: async () => {
          await supabase.auth.signOut()
        },
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}
