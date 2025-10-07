# Spotify Gabilan StreamDock

**Client extension for Spicetify that connects to the StreamDock Spotify Gabilan plugin.**

## Descrição

Esta extensão permite que o Spotify se conecte ao plugin Gabilan para StreamDock Mirabox, possibilitando controle remoto e integração avançada com o dispositivo StreamDock.

## Características

- Conexão WebSocket com o servidor Node.js do plugin StreamDock
- Sincronização em tempo real do estado de reprodução do Spotify
- Suporte para controle de playlists
- Captura de informações de faixas, álbuns e capas
- Integração com a API do Spotify via Spicetify

## Instalação

### Pré-requisitos

- [Spicetify](https://spicetify.app/) instalado e configurado
- Spotify Desktop Client

### Passos de Instalação

1. Clone este repositório ou baixe o arquivo `spotify_remote_extension.js`
2. Copie o arquivo para o diretório de extensões do Spicetify:
   - **Windows**: `%USERPROFILE%\.spicetify\Extensions\`
   - **Linux/macOS**: `~/.config/spicetify/Extensions/`

3. Adicione a extensão ao arquivo de configuração do Spicetify:
   ```bash
   spicetify config extensions spotify_remote_extension.js
   ```

4. Aplique as alterações:
   ```bash
   spicetify apply
   ```

## Uso

Após a instalação, a extensão será carregada automaticamente quando o Spotify iniciar. Ela tentará se conectar ao servidor WebSocket do plugin StreamDock Gabilan.

### Conexão com o StreamDock

A extensão se conecta automaticamente ao servidor local na porta padrão. Certifique-se de que o plugin StreamDock Gabilan esteja em execução.

## Funcionalidades

- **Sincronização de Estado**: Envia informações sobre a faixa atual, estado de reprodução, progresso e volume
- **Controle de Playlists**: Lista e gerencia playlists do usuário
- **Capas de Álbum**: Extrai e envia URLs de capas de álbuns
- **Comandos Remotos**: Recebe comandos do StreamDock para controlar o Spotify

## Compatibilidade

- Spotify Desktop Client (Windows, macOS, Linux)
- Spicetify v2.x ou superior
- StreamDock Mirabox com plugin Gabilan

## Notas Técnicas

Esta extensão **não** modifica o CSS ou a aparência do Spotify. Ela apenas adiciona funcionalidades de comunicação com o dispositivo StreamDock.

## Suporte

Para problemas ou dúvidas, abra uma issue neste repositório.

## Licença

MIT License

---

**Desenvolvido para integração com StreamDock Mirabox**
