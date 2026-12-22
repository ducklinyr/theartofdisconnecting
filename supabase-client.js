const SUPABASE_URL = "https://qpbxmuznbzqhmissbxkq.supabase.co";
const SUPABASE_PUBLISHABLE_KEY =
    "sb_publishable_al3up4rW0sTE11tKGu6UoA_ug9dVF_R";

window.oakTreeSupabaseUrl = SUPABASE_URL;
window.oakTreeSupabasePublishableKey = SUPABASE_PUBLISHABLE_KEY;
window.oakTreeSupabaseClient = window.supabase?.createClient(
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY
);
