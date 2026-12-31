// Endereço e chave pública do Supabase (a chave publicável pode ficar no código:
// quem protege os dados são as regras de acesso do banco).
window.CONFIG = {
  url: "https://wjdlkhapjuceezsgivfo.supabase.co",
  chave: "sb_publishable_jQuRcADHNnXrRHU0mZYiWg_gClrhw13",
  bucket: "fotos-entregas",
  retirada: true, // vendedor: retirar com o motorista, entregar, recusa e parcial
  etapas: true,   // conferência da carga, trava da saída, volta e viagem fechada
  fotoRecusa: true // foto obrigatória em toda não entrega e recusa, com saída se não der para tirar
};
