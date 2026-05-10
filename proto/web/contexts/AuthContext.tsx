'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import { auth, googleProvider } from '@/lib/firebase';

interface AuthContextType {
  user: User | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

class AuthErrorBoundary extends React.Component<
  { children: React.ReactNode; fallback: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode; fallback: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error: Error) {
    console.error('AuthProvider error boundary caught:', error);
  }
  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

function AuthProviderInner({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState(false);

  useEffect(() => {
    const timeout = setTimeout(() => {
      console.warn('Auth initialization timeout - continuing without auth');
      setLoading(false);
    }, 3000);

    if (!auth) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLoading(false);
      clearTimeout(timeout);
      return;
    }

    let unsubscribe: (() => void) | undefined;
    try {
      unsubscribe = onAuthStateChanged(
        auth,
        (user) => {
          setUser(user);
          setLoading(false);
          clearTimeout(timeout);
        },
        (error) => {
          console.error('Auth state change error:', error);
          setAuthError(true);
          setLoading(false);
          clearTimeout(timeout);
        },
      );
    } catch (error) {
      console.error('Failed to set up auth listener:', error);
      setAuthError(true);
      setLoading(false);
      clearTimeout(timeout);
    }

    return () => {
      unsubscribe?.();
      clearTimeout(timeout);
    };
  }, []);

  const signIn = async (email: string, password: string) => {
    if (!auth) throw new Error('Auth not initialized');
    await signInWithEmailAndPassword(auth, email, password);
  };

  const signUp = async (email: string, password: string) => {
    if (!auth) throw new Error('Auth not initialized');
    await createUserWithEmailAndPassword(auth, email, password);
  };

  const signInWithGoogle = async () => {
    if (!auth || !googleProvider) throw new Error('Auth not initialized');
    await signInWithPopup(auth, googleProvider);
  };

  const signOut = async () => {
    if (!auth) throw new Error('Auth not initialized');
    await firebaseSignOut(auth);
  };

  if (authError) {
    return (
      <AuthContext.Provider
        value={{
          user: null,
          loading: false,
          signIn: async () => {
            throw new Error('Auth service unavailable');
          },
          signUp: async () => {
            throw new Error('Auth service unavailable');
          },
          signInWithGoogle: async () => {
            throw new Error('Auth service unavailable');
          },
          signOut: async () => {},
        }}
      >
        {children}
      </AuthContext.Provider>
    );
  }

  return (
    <AuthContext.Provider value={{ user, loading, signIn, signUp, signInWithGoogle, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  return (
    <AuthErrorBoundary fallback={children}>
      <AuthProviderInner>{children}</AuthProviderInner>
    </AuthErrorBoundary>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    return {
      user: null,
      loading: true,
      signIn: async () => {
        throw new Error('Auth not initialized');
      },
      signUp: async () => {
        throw new Error('Auth not initialized');
      },
      signInWithGoogle: async () => {
        throw new Error('Auth not initialized');
      },
      signOut: async () => {
        throw new Error('Auth not initialized');
      },
    };
  }
  return context;
}
