export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    console.log('\n================================================================');
    console.log('🚀 THE CORE CRM - MOTOR MULTI-TENANT WHATSAPP EN LA NUBE ACTIVO');
    console.log('================================================================\n');
    const { startProactiveScheduler } = await import('@/lib/proactive-scheduler');
    startProactiveScheduler();
  }
}
