import { createContext, useContext, useState, useEffect, useCallback } from "react";
import api from "../api/client.js";
import { disconnectSocket } from "../utils/socket.js";

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [rider, setRider] = useState(null);
  const [restaurant, setRestaurant] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadMe = useCallback(async () => {
    const token = localStorage.getItem("dispatchx_token");
    if (!token) {
      setLoading(false);
      return;
    }
    try {
      const res = await api.get("/api/auth/me");
      const data = res.data?.data;
      setUser(data?.user || null);
      setRider(data?.rider || null);
      setRestaurant(data?.restaurant || null);
    } catch {
      localStorage.removeItem("dispatchx_token");
      setUser(null);
      setRider(null);
      setRestaurant(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMe();
  }, [loadMe]);

  const login = async (credentials) => {
    const res = await api.post("/api/auth/login", credentials);
    const data = res.data?.data;
    localStorage.setItem("dispatchx_token", data.accessToken);
    setUser(data.user);
    setRider(data.rider || null);
    setRestaurant(data.restaurant || null);
    return data.user;
  };

  const register = async (payload) => {
    const res = await api.post("/api/auth/register", payload);
    const data = res.data?.data;
    localStorage.setItem("dispatchx_token", data.accessToken);
    setUser(data.user);
    setRider(data.rider || null);
    setRestaurant(data.restaurant || null);
    return data.user;
  };

  const logout = async () => {
    try {
      await api.post("/api/auth/logout");
    } catch {
      // ignore
    }
    localStorage.removeItem("dispatchx_token");
    disconnectSocket();
    setUser(null);
    setRider(null);
    setRestaurant(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        setUser,
        rider,
        restaurant,
        setRider,
        setRestaurant,
        loading,
        login,
        register,
        logout,
        refreshUser: loadMe
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
