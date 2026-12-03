from fastapi import FastAPI
from fastapi.exceptions import HTTPException
from hbentory.ai_service.schemas import QueryAgent, AgentOutput
from hbentory.ai_service.agent import root_agent
from google.adk.sessions import InMemorySessionService
from google.adk.runners import Runner
from google.genai import types
import logging

logger = logging.getLogger(__name__)
app = FastAPI(title="ai_service")
session_service = InMemorySessionService()
runner = Runner(
    agent=root_agent,
    app_name="ai_service",
    session_service=session_service,
)

@app.post('/chat')
async def chat_agent(query: QueryAgent) -> AgentOutput:
    if query.session_id:
        session = await session_service.get_session(
            app_name="ai_service",
            user_id='default',
            session_id=query.session_id,
        )
    else:
        session = None
    if session is None:
        session = await session_service.create_session(
            app_name='ai_service',
            user_id='default'
        )
    content = types.Content(
        role='user',
        parts=[types.Part(text=query.query)]
    )
    output = ''
    try:
        async for event in runner.run_async(
            user_id='default',
            session_id=session.id,
            new_message=content,
        ):
            if event.is_final_response() and event.content and event.content.parts:
                text_parts = [part.text for part in event.content.parts if part.text]
                if text_parts:
                    output = "\n".join(text_parts)
    except Exception as exc:
        logger.exception("Error ejecutando consulta en root_agent")
        raise HTTPException(
            status_code=503,
            detail="Error: 503 Servicio de IA o MCP caidos.",
        ) from exc
    if not output.strip():
        raise HTTPException(
            status_code=502,
            detail="Error: 502 output vacio.",
        )
    return AgentOutput(output=output, session_id=session.id)
