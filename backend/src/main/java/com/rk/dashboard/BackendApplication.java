package com.rk.dashboard;

import java.util.TimeZone;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@SpringBootApplication
public class BackendApplication {

    private static final Logger logger = LoggerFactory.getLogger(BackendApplication.class);
    private static final String CLASSNAME = "BackendApplication";

    // Java on Windows reports India Standard Time as the legacy alias "Asia/Calcutta".
    // Newer PostgreSQL builds (e.g. postgres:18 on Debian 13) no longer accept that alias
    // and refuse the connection, so we switch to the canonical id for the same zone.
    private static final String LEGACY_INDIA_ZONE = "Asia/Calcutta";
    private static final String CANONICAL_INDIA_ZONE = "Asia/Kolkata";

    public static void main(String[] args) {
        logger.info("ClassName : {}, Entering method main", CLASSNAME);
        normalizeDefaultTimeZone();
        logger.debug("ClassName : {}, JVM default time zone is now {}", CLASSNAME, TimeZone.getDefault().getID());
        SpringApplication.run(BackendApplication.class, args);
        logger.debug("ClassName : {}, Spring application started with {} argument(s)", CLASSNAME, args.length);
        logger.info("ClassName : {}, Exiting method main", CLASSNAME);
    }

    private static void normalizeDefaultTimeZone() {
        logger.info("ClassName : {}, Entering method normalizeDefaultTimeZone", CLASSNAME);
        String currentZoneId = TimeZone.getDefault().getID();
        logger.debug("ClassName : {}, Current JVM default time zone : {}", CLASSNAME, currentZoneId);
        if (LEGACY_INDIA_ZONE.equals(currentZoneId)) {
            logger.debug("ClassName : {}, Legacy time zone alias {} detected", CLASSNAME, currentZoneId);
            TimeZone.setDefault(TimeZone.getTimeZone(CANONICAL_INDIA_ZONE));
            logger.debug("ClassName : {}, Replaced time zone {} with {}", CLASSNAME, currentZoneId, CANONICAL_INDIA_ZONE);
        }
        logger.info("ClassName : {}, Exiting method normalizeDefaultTimeZone", CLASSNAME);
    }

    @Bean
    public org.springframework.boot.autoconfigure.jooq.DefaultConfigurationCustomizer configurationCustomizer() {
        return (c) -> c.settings()
                .withRenderNameCase(org.jooq.conf.RenderNameCase.LOWER)
                .withRenderQuotedNames(org.jooq.conf.RenderQuotedNames.NEVER);
    }

    @Bean
    public WebMvcConfigurer corsConfigurer() {
        return new WebMvcConfigurer() {
            @Override
            public void addCorsMappings(CorsRegistry registry) {
                registry.addMapping("/**")
                        .allowedOrigins("*")
                        .allowedMethods("*");
            }
        };
    }
}
