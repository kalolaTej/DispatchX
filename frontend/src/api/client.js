import axios from "axios";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "",
  withCredentials: true,
  headers: {
    "Content-Type": "application/json"
  }
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("dispatchx_token");
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401 && !error.config?.url?.includes("/api/auth/")) {
      localStorage.removeItem("dispatchx_token");
      localStorage.removeItem("dispatchx_user");
    }
    return Promise.reject(error);
  }
);

export const getErrorMessage = (error) => {
  return error?.response?.data?.message || error?.message || "Something went wrong";
};

export default api;
